// The terminal binary's worker: it plays fixtures/streams/<name>.jsonl through
// the openui-exact bridge and talks newline-delimited JSON over stdio.
//
//   bun worker.ts <name> [speed]
//
// stdout: one OpenUIView per line, each time the snapshot changes (as the
//   recording plays, then after each action).
// stdin: one `{ "id", "kind", "value" }` per line, an action on node `id`
//   ("press" or "edit"); the worker runs it and writes the next view.
// It exits when stdin closes, so it never outlives the terminal binary.
import { createOpenUIBridge, parseRecording, type OpenUIView } from '../../packages/openui-exact/src/index.ts';
import { findLibrary } from '../../packages/openui-exact/src/library/libraries.ts';

/** Why the worker cannot play, on one stderr line, which the terminal shows. */
function fail(why: string): never {
  process.stderr.write(`${why}\n`);
  process.exit(1);
}

const [name = 'order', speedArg = ''] = process.argv.slice(2);
const speed = Number(speedArg) > 0 ? Number(speedArg) : 1;
if (!/^[\w-]+$/.test(name)) fail(`no recording named ${JSON.stringify(name)}`);
const file = Bun.file(new URL(`../../fixtures/streams/${name}.jsonl`, import.meta.url));
if (!(await file.exists())) fail(`no recording fixtures/streams/${name}.jsonl`);
const { recording, issues } = parseRecording(await file.text(), name);
if (!recording) fail(`${name}.jsonl: ${issues.map((i) => `line ${i.line}: ${i.message}`).join('; ')}`);
const library =
  findLibrary(recording.header.library) ??
  fail(`${name}.jsonl names library ${recording.header.library}, which this package lacks`);

const bridge = createOpenUIBridge({ library });
let last: OpenUIView | null = null;
const write = (view: OpenUIView) => {
  if (view === last) return;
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

const Action = (line: string) => JSON.parse(line) as { id: string; kind: 'press' | 'edit'; value: string };

// Actions wait for the stream's end, as the bridge refuses them before it.
const played = play();
let buffered = '';
for await (const bytes of Bun.stdin.stream()) {
  buffered += new TextDecoder().decode(bytes);
  let at: number;
  while ((at = buffered.indexOf('\n')) >= 0) {
    const line = buffered.slice(0, at).trim();
    buffered = buffered.slice(at + 1);
    if (!line) continue;
    const text = await played;
    const { id, kind, value } = Action(line);
    await bridge.act(name, id, kind, value);
    write(bridge.view(name, text, true));
  }
}
process.exit(0);
