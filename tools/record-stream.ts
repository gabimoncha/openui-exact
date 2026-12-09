// Records the demo's model streams with Codex CLI, on the user's own Codex
// subscription (no API key), into fixtures/streams/<name>.jsonl.
//
//   bun tools/record-stream.ts [--model <model>] [<scenario> …]   all five by default
//
// Each scenario's prompt goes to `codex exec --json --sandbox read-only`, run
// from a new empty folder under the system temp folder, after the default
// library's system prompt (`generatePrompt`; edit mode for `edit-patch`, whose
// request also carries the dashboard recording's program). Codex prints whole
// messages, not token deltas, so the recorder takes the last `item.completed`
// `agent_message`, strips an outer code fence only (and says so in the
// header's `notes`), and cuts the text into 12–24 character chunks 35–50 ms
// apart. The header says the timing is synthetic. The OpenUI Lang itself is
// never edited: a recording that fails `bun run oui:lint` is written anyway and
// the run exits 1, so it can be recorded again.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  DEFAULT_LIBRARY_ID,
  DEFAULT_LIBRARY_VERSION,
  defaultLibrary,
} from '../packages/openui-exact/src/library/default.ts';
import { generatePrompt } from '../packages/openui-exact/src/library/library.ts';
import {
  parseRecording,
  type RecordingChunk,
  type RecordingHeader,
} from '../packages/openui-exact/src/wire/recording.ts';
import { lintFile } from './oui-lint.ts';

export const STREAMS = resolve(import.meta.dir, '../fixtures/streams');

export type Scenario = {
  name: string;
  /** What the user asks, as the demo shows it in the chat. */
  prompt: string;
  /** The recording this one edits: it streams as an edit patch over that reply. */
  base?: string;
  /** The recording the demo plays when this reply's `@ToAssistant` fires. */
  followUp?: string;
};

/** The demo's scenarios; apps/demo/app.contract's `prompt()` shows the same prompts. */
export const SCENARIOS: Scenario[] = [
  {
    name: 'dashboard',
    prompt:
      'A sales dashboard for a coffee roaster: four KPI cards, monthly revenue as a chart, the top products in a table, and a button that asks you to add sales by weekday.',
    followUp: 'edit-patch',
  },
  {
    name: 'form',
    prompt:
      'A booking form for a bike repair shop: name, email, a service to pick, a date, notes, and a submit button, with required fields checked.',
  },
  {
    name: 'charts',
    prompt: "Charts of a website's traffic: visits by month, sources as a share, and sign-ups against visits.",
  },
  {
    name: 'table',
    prompt:
      'A table of eight open support tickets with their status, priority and owner, and tabs to filter by status.',
  },
  {
    name: 'edit-patch',
    prompt: 'Add a chart of sales by weekday under the revenue chart.',
    base: 'dashboard',
  },
];

const ANSWER_RULES = 'Answer with the OpenUI Lang program only: no prose, no code fence, and run no commands or tools.';

/** The text Codex gets: the system prompt, then the request (and, for an edit, the program it changes). */
export function codexPrompt(scenario: Scenario, baseProgram = ''): string {
  const system = generatePrompt(defaultLibrary, scenario.base ? { editMode: true } : {});
  const current = scenario.base ? `\n\n## Current program\n\n${baseProgram.trim()}\n` : '';
  return `${system}${current}\n\n## Request\n\n${scenario.prompt}\n\n${ANSWER_RULES}\n`;
}

/**
 * The reply in a `codex exec --json` transcript: the text of the last
 * `item.completed` `agent_message`, with an outer code fence removed. `notes`
 * says what was removed.
 */
export function parseCodexEvents(jsonl: string): { text: string; notes: string[] } {
  let message: string | null = null;
  for (const line of jsonl.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    const event = JSON.parse(line) as { type?: string; item?: { type?: string; text?: string } };
    if (event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string')
      message = event.item.text;
  }
  if (message === null) throw new Error('the transcript holds no item.completed agent_message');
  const notes: string[] = [];
  const fenced = /^\s*```[\w-]*\n([\s\S]*?)\n```\s*$/.exec(message);
  if (fenced) {
    notes.push('removed the code fence around the reply');
    message = fenced[1]!;
  }
  return { text: `${message.trim()}\n`, notes };
}

/** A deterministic random number generator (mulberry32), so a re-run cuts the same chunks. */
function random(seed: string): () => number {
  let a = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 1779033703);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cuts text into 12–24 character chunks 35–50 ms apart, as a model's tokens arrive, wherever they fall. */
export function chunkText(text: string, seed: string): RecordingChunk[] {
  const next = random(seed);
  const chunks: RecordingChunk[] = [];
  let t = 0;
  for (let at = 0; at < text.length;) {
    const size = 12 + Math.floor(next() * 13);
    t += 35 + Math.floor(next() * 16);
    chunks.push({ t, text: text.slice(at, at + size) });
    at += size;
  }
  return chunks;
}

/** A recording file's text: the header line, then a line per chunk. */
export function recordingText(header: RecordingHeader, chunks: RecordingChunk[]): string {
  return [header, ...chunks].map((line) => JSON.stringify(line)).join('\n') + '\n';
}

/** The model Codex uses when none is named: the top-level `model` of its config. */
function configuredModel(): string {
  const home = process.env.CODEX_HOME ?? join(homedir(), '.codex');
  try {
    const config = readFileSync(join(home, 'config.toml'), 'utf8');
    return /^model\s*=\s*"([^"]+)"/m.exec(config)?.[1] ?? 'default';
  } catch {
    return 'default';
  }
}

async function program(name: string): Promise<string> {
  const { recording, issues } = parseRecording(await Bun.file(join(STREAMS, `${name}.jsonl`)).text(), name);
  if (!recording) throw new Error(`${name}.jsonl: ${issues.map((i) => i.message).join('; ')}`);
  return recording.chunks.map((c) => c.text).join('');
}

async function record(scenario: Scenario, model: string): Promise<boolean> {
  const empty = mkdtempSync(join(tmpdir(), 'openui-record-'));
  try {
    const input = codexPrompt(scenario, scenario.base ? await program(scenario.base) : '');
    const args = ['codex', 'exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral'];
    const proc = Bun.spawn([...args, '-m', model, '-C', empty, '-'], {
      cwd: empty,
      stdin: new Blob([input]),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(`codex exec exited ${code}: ${err.split('\n').slice(-5).join('\n')}`);
    const { text, notes } = parseCodexEvents(out);
    const header: RecordingHeader = {
      name: scenario.name,
      source: `codex-cli (${model}); synthetic chunk timing`,
      library: `${DEFAULT_LIBRARY_ID}@${DEFAULT_LIBRARY_VERSION}`,
      prompt: scenario.prompt,
      ...(scenario.base ? { base: scenario.base } : {}),
      ...(scenario.followUp ? { followUp: scenario.followUp } : {}),
      ...(notes.length ? { notes } : {}),
    };
    const file = join(STREAMS, `${scenario.name}.jsonl`);
    await Bun.write(file, recordingText(header, chunkText(text, scenario.name)));
    const problems = (await lintFile(file)).filter((p) => p.severity === 'error');
    for (const p of problems) console.error(`${p.file}:${p.line}:${p.col} [${p.id}] ${p.message}`);
    console.log(
      `${scenario.name}: ${text.length} characters${problems.length ? `, ${problems.length} lint errors` : ''}`,
    );
    return problems.length === 0;
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--model');
  const model = at >= 0 ? args[at + 1]! : configuredModel();
  const names = args.filter((arg, i) => !arg.startsWith('--') && (at < 0 || i !== at + 1));
  const wanted = names.length ? SCENARIOS.filter((s) => names.includes(s.name)) : SCENARIOS;
  if (names.length && wanted.length !== names.length) {
    console.error(`unknown scenario; one of: ${SCENARIOS.map((s) => s.name).join(', ')}`);
    process.exit(2);
  }
  let ok = true;
  // In order: an edit reads the recording it edits.
  for (const scenario of wanted) ok = (await record(scenario, model)) && ok;
  process.exit(ok ? 0 : 1);
}
