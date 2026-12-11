// The terminal binary's worker: it plays fixtures/streams/<name>.jsonl through
// the openui-exact bridge and talks newline-delimited JSON over stdio.
//
//   bun worker.ts <name> [speed]
//
// stdout: one OpenUIView per line: each time the snapshot changes as the
//   recording plays, the last one with `"streaming":false`, then exactly one
//   after each action, so the binary can count its answers.
// stdin: one `{ "id", "kind", "value" }` per line, an action on node `id`
//   ("press" or "edit"); the worker runs it and writes the next view.
// It exits when stdin closes, so it never outlives the terminal binary.
import {
  createOpenUIBridge,
  findLibrary,
  parseRecording,
  type OpenUIView,
} from '../../packages/openui-exact/src/index.ts';

/** Why the worker cannot play, on one stderr line, which the terminal shows. */
function fail(why: string): never {
  process.stderr.write(`${why}\n`);
  process.exit(1);
}

const [name = 'order', speedArg = ''] = process.argv.slice(2);
// A speed is a decimal number above 0, as src/main.rs checks it; none plays
// the recording as recorded.
const speed = speedArg === '' ? 1 : Number(speedArg);
if (!/^\d*\.?\d+$/.test(speedArg || '1') || !Number.isFinite(speed) || speed <= 0)
  fail(`--speed takes a number above 0, not ${JSON.stringify(speedArg)}`);
if (!/^\w[\w-]*$/.test(name)) fail(`no recording named ${JSON.stringify(name)}`);
const file = Bun.file(new URL(`../../fixtures/streams/${name}.jsonl`, import.meta.url));
if (!(await file.exists())) fail(`no recording fixtures/streams/${name}.jsonl`);
const { recording, issues } = parseRecording(await file.text(), name);
if (!recording) fail(`${name}.jsonl: ${issues.map((i) => `line ${i.line}: ${i.message}`).join('; ')}`);
const library =
  findLibrary(recording.header.library) ??
  fail(`${name}.jsonl names library ${recording.header.library}, which this package lacks`);

const bridge = createOpenUIBridge({ library });
let last: OpenUIView | null = null;
const write = (view: OpenUIView, always = false) => {
  if (view === last && !always) return;
  last = view;
  process.stdout.write(`${JSON.stringify(view)}\n`);
};

async function play() {
  const start = performance.now();
  let text = '';
  write(bridge.view(name, text, false));
  for (const chunk of recording!.chunks) {
    const wait = start + chunk.t / speed - performance.now();
    if (wait > 0) await Bun.sleep(wait);
    text += chunk.text;
    write(bridge.view(name, text, false));
  }
  write(bridge.view(name, text, true));
  return text;
}

type WorkerAction = { id: string; kind: 'press' | 'edit'; value: string };

function parseAction(line: string): WorkerAction {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch (err) {
    fail(`invalid action JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    fail(`invalid action: expected a JSON object, got ${Array.isArray(raw) ? 'array' : String(raw)}`);
  const { id, kind, value } = raw as Record<string, unknown>;
  if (typeof id !== 'string') fail(`invalid action: "id" must be a string, got ${typeof id}`);
  if (kind !== 'press' && kind !== 'edit')
    fail(
      `invalid action: "kind" must be "press" or "edit", got ${kind === undefined ? 'missing' : JSON.stringify(kind)}`,
    );
  if (typeof value !== 'string') fail(`invalid action: "value" must be a string, got ${typeof value}`);
  return { id, kind, value };
}

// Actions wait for the stream's end, as the bridge refuses them before it.
const played = play();
let activeMessage = name;
let activeText = '';
let activeBase: string | undefined;
let followApplied = false;

async function applyFollowUp(): Promise<OpenUIView | null> {
  const followName = recording!.header.followUp;
  if (typeof followName !== 'string' || followApplied || !/^\w[\w-]*$/.test(followName)) return null;
  const followFile = Bun.file(new URL(`../../fixtures/streams/${followName}.jsonl`, import.meta.url));
  if (!(await followFile.exists())) return null;
  const parsed = parseRecording(await followFile.text(), followName);
  if (!parsed.recording) return null;
  followApplied = true;
  const patchText = parsed.recording.chunks.map((c) => c.text).join('');
  activeBase = activeMessage;
  activeMessage = followName;
  activeText = patchText;
  return bridge.view(activeMessage, activeText, true, activeBase);
}

async function run(line: string) {
  const { id, kind, value } = parseAction(line);
  const baseText = await played;
  if (!activeText) activeText = baseText;
  const beforeEvents = last?.events.length ?? 0;
  await bridge.act(activeMessage, id, kind, value);
  const next = bridge.view(activeMessage, activeText, true, activeBase);
  const addedContinue = next.events.slice(beforeEvents).some((e) => e.type === 'continue_conversation');
  if (addedContinue) {
    const merged = await applyFollowUp();
    if (merged) {
      write(merged, true);
      return;
    }
  }
  write(next, true);
}

// One decoder for the whole stream: a character split across two reads
// stays whole. Cap buffered stdin lines so an oversized write cannot exhaust memory.
const MAX_ACTION_LINE_CHARS = 64 * 1024;
const decoder = new TextDecoder();
let buffered = '';
for await (const bytes of Bun.stdin.stream()) {
  buffered += decoder.decode(bytes, { stream: true });
  let at: number;
  while ((at = buffered.indexOf('\n')) >= 0) {
    const line = buffered.slice(0, at).trim();
    buffered = buffered.slice(at + 1);
    if (line.length > MAX_ACTION_LINE_CHARS) fail('action line exceeded size limit');
    if (line) await run(line);
  }
  if (buffered.length > MAX_ACTION_LINE_CHARS) fail('action line exceeded size limit');
}
buffered += decoder.decode();
if (buffered.length > MAX_ACTION_LINE_CHARS) fail('action line exceeded size limit');
if (buffered.trim()) await run(buffered.trim());
process.exit(0);
