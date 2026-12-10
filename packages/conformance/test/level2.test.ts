// Catches: a press, a typed value or a tool result doing something else in the
// bridge than the spec says: wrong host events, wrong state, wrong form scope,
// tool calls that run, repeat or stop at the wrong time.
//
// The 12 level 2 cases of spec/fixtures/1.0 (`interactions.json`), driven
// through createOpenUIBridge's `act` with a mock ToolProvider, the way the
// demo's Contract views drive it. Ported from thesysdev/openui
// packages/lang-core/src/runtime/renderer/__tests__/conformance.interactions.test.ts
// and its headless driver headless.ts (MIT, 3fc8310a). The same cases on a real
// Exact host belong to W4.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import {
  dirs,
  inspectedBridge,
  json,
  nodeOf,
  readJson,
  readText,
  same,
  SPEC_DIR,
  str,
  type Dict,
} from '../src/drive.ts';
import { ratchetCase } from '../src/ratchet.ts';

const SUITE = 'level2';

/** A host event as the spec writes it (language.md §6.3), from the bridge's HostEvent row. */
const specEvent = (e: { type: string; message: string; params: string; formName: string; formState: string }) => ({
  type: e.type,
  humanFriendlyMessage: e.message,
  params: JSON.parse(e.params) as unknown,
  formName: e.formName === '' ? undefined : e.formName,
  formState: JSON.parse(e.formState) as unknown,
});

/** Lets a tool's promise and the bridge's follow-up renders finish. */
const settle = async () => {
  for (let k = 0; k < 5; k++) await new Promise((r) => setTimeout(r, 0));
};

async function runInteractions(
  program: string,
  { interactions: steps, expected }: { interactions: Dict[]; expected: Dict },
) {
  const toolCalls: Dict[] = [];
  const results: Record<string, unknown> = {};
  const tools = async (tool: string, args: Record<string, unknown>) => {
    if (!(tool in results)) throw new Error(`tool not found: ${tool}`);
    toolCalls.push({ tool, args: json(args) });
    return json(results[tool]);
  };
  // Tool steps before the first user step apply before the program mounts.
  let i = 0;
  for (; i < steps.length && 'tool' in steps[i]!; i++) results[steps[i]!.tool as string] = steps[i]!.result;

  const { bridge } = inspectedBridge(fixturesLibrary, tools);
  const message = 'm';
  const diffs: string[] = [];
  bridge.view(message, program, true);
  await settle();
  for (; i < steps.length; i++) {
    const s = steps[i]!;
    if ('tool' in s) {
      results[s.tool as string] = s.result;
      continue;
    }
    const view = bridge.view(message, program, true);
    const [id, text] = 'type' in s ? (s.type as [string, string]) : [s.click as string, ''];
    const node = nodeOf(view, id);
    if (!node) {
      diffs.push(`step ${i}: nothing rendered for ${id}`);
      break;
    }
    const beforeMutationErrors = view.errors.filter((e) => e.source === 'mutation').length;
    const ack = await bridge.act(message, node.id, 'type' in s ? 'edit' : 'press', text);
    // A failed mutation stops the plan (§6.3) and acks the press as failed,
    // with the mutation's error the view reports; any other failed ack is a refusal.
    const mutationErrors = bridge.view(message, program, true).errors.filter((e) => e.source === 'mutation');
    if (mutationErrors.length > beforeMutationErrors) {
      if (ack.ok || !mutationErrors.some((e) => e.message === ack.error)) {
        diffs.push(`step ${i}: ${id} failed mutation did not fail ack: ok=${ack.ok} error=${str(ack.error)}`);
      }
    } else if (!ack.ok) {
      diffs.push(`step ${i}: ${id} refused: ${ack.error}`);
    }
    await settle();
  }

  const view = bridge.view(message, program, true);
  const events = view.events.map(specEvent);
  // Each expected event is compared on the keys it lists; null means absent or null.
  const want = (expected.events as Dict[]) ?? [];
  if (want.length !== events.length) {
    diffs.push(`events: expected ${want.length} ${str(want)}, got ${events.length} ${str(json(events))}`);
  } else {
    want.forEach((w, k) => {
      for (const [key, v] of Object.entries(w)) {
        const got = (events[k] as Dict)[key];
        if (v === null ? got != null : !same(v, got))
          diffs.push(`event ${k} ${key}: expected ${str(v)}, got ${got === undefined ? 'absent' : str(got)}`);
      }
    });
  }
  const state = Object.fromEntries(view.state.map(({ name, value }) => [name, JSON.parse(value) as unknown]));
  for (const [key, v] of Object.entries((expected.state as Dict) ?? {})) {
    if (!same(v, state[key])) diffs.push(`state ${key}: expected ${str(v)}, got ${str(state[key])}`);
  }
  // Consecutive identical calls count once.
  const calls = toolCalls.filter((c, k) => k === 0 || !same(c, toolCalls[k - 1]));
  if (expected.toolCalls && !same(expected.toolCalls, calls))
    diffs.push(`toolCalls: expected ${str(expected.toolCalls)}, got ${str(calls)}`);
  return diffs;
}

const ids: string[] = [];
describe('spec/fixtures/1.0 level 2 (interactions), through the bridge', () => {
  for (const area of dirs(SPEC_DIR)) {
    for (const name of dirs(SPEC_DIR, area)) {
      const folder = join(SPEC_DIR, area, name);
      if (!existsSync(join(folder, 'interactions.json'))) continue;
      const id = `${area}/${name}`;
      ids.push(id);
      const files = Object.fromEntries(readdirSync(folder).map((f) => [f, readText(folder, f)]));
      ratchetCase(SUITE, id, () => runInteractions(files['input.oui']!, readJson(folder, 'interactions.json')));
    }
  }
  test('finds all 12 level 2 cases', () => expect(ids.length).toBe(12));
});
