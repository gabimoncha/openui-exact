// Catches: the recorder taking the wrong text out of a `codex exec --json`
// transcript (an earlier message, the event wrapper, a fence left in), chunk
// timing that runs backwards or outside the 12–24 character, 35–50 ms cadence,
// chunks that do not join back to the reply, a recording the wire schema
// refuses, and the demo's prompts drifting from the recorded ones. It reads a
// recorded transcript and never runs Codex.
import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { parseRecording } from '../../openui-exact/src/wire/recording.ts';
import { chunkText, codexPrompt, parseCodexEvents, recordingText, SCENARIOS } from '../../../tools/record-stream.ts';

const transcript = await Bun.file(resolve(import.meta.dir, '../fixtures/codex-exec.jsonl')).text();

describe('tools/record-stream.ts', () => {
  test('takes the agent message out of a recorded codex exec --json transcript', () => {
    expect(parseCodexEvents(transcript)).toEqual({ text: 'root = Col([t])\nt = TextContent("hi")\n', notes: [] });
  });

  test('takes the last agent message, strips only an outer fence, and says so', () => {
    const fenced = transcript
      .replace('"text":"root', '"text":"```openui\\nroot')
      .replace('TextContent(\\"hi\\")"', 'TextContent(\\"hi\\")\\n```"');
    const earlier = JSON.stringify({
      type: 'item.completed',
      item: { id: 'item_x', type: 'agent_message', text: 'draft' },
    });
    const { text, notes } = parseCodexEvents(`${earlier}\n${fenced}`);
    expect(text).toBe('root = Col([t])\nt = TextContent("hi")\n');
    expect(notes).toEqual(['removed the code fence around the reply']);
  });

  test('refuses a transcript without an agent message', () => {
    expect(() => parseCodexEvents('{"type":"turn.started"}\n')).toThrow('no item.completed agent_message');
  });

  test('cuts 12–24 characters 35–50 ms apart, the same way each run, and joins back to the reply', () => {
    const text = 'root = Col([header, kpis])\n'.repeat(20);
    const chunks = chunkText(text, 'dashboard');
    expect(chunks).toEqual(chunkText(text, 'dashboard'));
    expect(chunks.map((c) => c.text).join('')).toBe(text);
    chunks.slice(0, -1).forEach((c) => expect(c.text.length).toBeWithin(12, 25));
    chunks.forEach((c, i) => expect(c.t - (chunks[i - 1]?.t ?? 0)).toBeWithin(35, 51));
  });

  test('writes a recording the wire schema reads, with a header that says the timing is synthetic', () => {
    const header = {
      name: 'dashboard',
      source: 'codex-cli (some-model); synthetic chunk timing',
      library: 'openui-exact@0.1.0',
    };
    const { recording, issues } = parseRecording(
      recordingText(header, chunkText('root = Col([])\n', 'x')),
      'dashboard',
    );
    expect(issues).toEqual([]);
    expect(recording?.header.source).toContain('synthetic chunk timing');
  });

  test('an edit asks for a patch over the program it edits', () => {
    const edit = SCENARIOS.find((s) => s.base)!;
    const prompt = codexPrompt(edit, 'root = Col([kpis])\n');
    expect(prompt).toContain('## Edit Mode');
    expect(prompt).toContain('## Current program\n\nroot = Col([kpis])\n');
    expect(prompt).toContain(edit.prompt);
  });

  test("the demo shows each scenario's recorded prompt", async () => {
    const contract = await Bun.file(resolve(import.meta.dir, '../../../apps/demo/app.contract')).text();
    for (const s of SCENARIOS) expect(contract).toContain(JSON.stringify(s.prompt));
  });
});
