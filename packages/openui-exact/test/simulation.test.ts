// Deterministic Simulation Testing (DST) harness for OpenUIBridge:
// drives 60 seeded multi-step schedules (50 steps each) plus focused seeded
// stress schedules over streaming, base switches, concurrent async act() calls,
// interleaved view() calls, form edits, @Reset, and forget().
import { describe, expect, test } from 'bun:test';
import {
  assertValidView,
  createOpenUIBridge,
  extendLibrary,
  fixturesLibrary,
  type OpenUIAck,
  type OpenUIBridge,
  type OpenUIView,
} from '../src/index.ts';

// ─── Seeded PRNG (Mulberry32) ───

type Rng = {
  readonly seed: number;
  next(): number;
  int(min: number, max: number): number;
  bool(p?: number): boolean;
  pick<T>(items: readonly T[]): T;
};

function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const bool = (p = 0.5) => next() < p;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  return { seed, next, int, bool, pick };
}

async function withSeedAsync(seed: number, label: string, fn: (rng: Rng) => Promise<void>): Promise<void> {
  try {
    await fn(createRng(seed));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`[seed=${seed}] ${label}: ${detail}`, { cause: error });
  }
}

/** Deterministic microtask flush (no wall-clock timers). */
async function flushTurns(count = 24): Promise<void> {
  for (let i = 0; i < count; i++) await Promise.resolve();
}

type Gate = {
  id: number;
  tool: string;
  args: Record<string, unknown>;
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  settled: boolean;
};

function createGate(id: number, tool: string, args: Record<string, unknown>): Gate {
  let resolve!: (value: unknown) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { id, tool, args, promise, resolve, reject, settled: false };
}

const simLibrary = extendLibrary(fixturesLibrary, {
  functions: {
    add: [
      {
        name: 'Boom',
        signature: 'Boom() -> string',
        params: {},
        fn: () => {
          throw new Error('sim-boom');
        },
      },
    ],
  },
});

const stateMap = (view: OpenUIView): Record<string, unknown> =>
  Object.fromEntries(view.state.map((e) => [e.name, JSON.parse(e.value) as unknown]));

const findNodeId = (view: OpenUIView, component: string): string | undefined =>
  view.nodes.find((n) => n.id === component || n.id.endsWith(`/${component}`))?.id;

/**
 * Generates a program with a unique mutation statement id, a unique variable
 * exclusive to `tag`, a shared variable, a bound form input, an unbound form
 * input, a slow async mutation button, an error-before-mutation button, and a
 * @Reset button.
 */
function makeProgram(tag: string, mutId: string): string {
  return [
    `$only_${tag} = "${tag}-init"`,
    `$shared = "${tag}-shared"`,
    `$after = "none"`,
    `root = Stack([Form("f", [bound, unbound, go, errGo, resetBtn]), Text($only_${tag}), Text($shared), Text($after)])`,
    `bound = Input("bound", "Bound", $only_${tag})`,
    `unbound = Input("note", "Note", "${tag}-note")`,
    `${mutId} = Mutation("tool_${tag}", {v: $only_${tag}})`,
    `go = Button("Go", Action([@Run(${mutId}), @Set($after, "done-${tag}"), @ToAssistant("ev-${tag}")]))`,
    `errGo = Button("ErrGo", Action([@Set($shared, @Boom()), @Run(${mutId})]))`,
    `resetBtn = Button("Reset", @Reset($only_${tag}, $shared, $after))`,
    '',
  ].join('\n');
}

function makePatch(tag: string, seq: number): string {
  return `banner = Text("patch-${tag}-${seq}")\n`;
}

function makeSessProg(sess: string): string {
  return (
    `$v = "0"\nroot = Stack([Text($v), b1, b2])\n` +
    `m1 = Mutation("m1", {sess: "${sess}"})\n` +
    `m2 = Mutation("m2", {sess: "${sess}"})\n` +
    `b1 = Button("B1", Action([@Run(m1), @Set($v, "1")]))\n` +
    `b2 = Button("B2", Action([@Run(m2), @Set($v, "2")]))\n`
  );
}

// ─── 1. Full randomized DST harness: 60 seeds x 50 steps ───

type TrackedAct = {
  id: number;
  kind: 'go' | 'errGo' | 'edit' | 'reset';
  tag: string;
  launchEpoch: number;
  abortedByEpoch: boolean;
  settled: boolean;
  ack: OpenUIAck | null;
  promise: Promise<OpenUIAck>;
};

describe('simulation: deterministic multi-step OpenUIBridge schedules', () => {
  test('60 seeded schedules (50 steps each) preserve all view, concurrency, epoch, error, and adopt invariants', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      await withSeedAsync(seed, 'DST 50-step schedule', async (rng) => {
        let nextGateId = 1;
        let nextActId = 1;
        let epoch = 0;
        let activeTools = 0;
        let overlapDetected = false;
        const activeByEpoch = new Map<number, number>();
        const gates: Gate[] = [];
        const toolOrder: number[] = [];

        const bridge: OpenUIBridge = createOpenUIBridge({
          library: simLibrary,
          verify: true,
          tools: async (tool, args) => {
            const launchedEpoch = epoch;
            const prev = activeByEpoch.get(launchedEpoch) ?? 0;
            // Record same-epoch overlap outside the tool body so runtime cannot catch it as a tool error.
            if (prev > 0) overlapDetected = true;
            activeByEpoch.set(launchedEpoch, prev + 1);
            activeTools += 1;
            const gate = createGate(nextGateId++, tool, args);
            gates.push(gate);
            toolOrder.push(gate.id);
            try {
              return await gate.promise;
            } finally {
              activeTools -= 1;
              const cur = (activeByEpoch.get(launchedEpoch) ?? 1) - 1;
              if (cur <= 0) activeByEpoch.delete(launchedEpoch);
              else activeByEpoch.set(launchedEpoch, cur);
            }
          },
        });

        // Pre-populate two settled base sessions with distinct state and unbound form values.
        const baseAProg = makeProgram('baseA', 'mA');
        const baseBProg = makeProgram('baseB', 'mB');
        const viewA = bridge.view('baseA', baseAProg, true);
        const viewB = bridge.view('baseB', baseBProg, true);
        assertValidView(viewA);
        assertValidView(viewB);

        // Mutate baseA and baseB so their exported state differs from defaults.
        const aBound = findNodeId(viewA, 'bound')!;
        const aUnbound = findNodeId(viewA, 'unbound')!;
        const bBound = findNodeId(viewB, 'bound')!;
        const bUnbound = findNodeId(viewB, 'unbound')!;
        expect((await bridge.act('baseA', aBound, 'edit', `A-val-${seed}`)).ok).toBe(true);
        expect((await bridge.act('baseA', aUnbound, 'edit', `A-note-${seed}`)).ok).toBe(true);
        expect((await bridge.act('baseB', bBound, 'edit', `B-val-${seed}`)).ok).toBe(true);
        expect((await bridge.act('baseB', bUnbound, 'edit', `B-note-${seed}`)).ok).toBe(true);
        const baseASnapshot = bridge.view('baseA', baseAProg, true);
        const baseBSnapshot = bridge.view('baseB', baseBProg, true);
        const expectedBaseAState = stateMap(baseASnapshot);
        const expectedBaseBState = stateMap(baseBSnapshot);

        // Active target session state tracked by the harness.
        const MSG = 'sim';
        let standaloneSeq = 0;
        let patchSeq = 0;
        let mode: 'none' | 'standalone' | 'edit' = 'none';
        let activeBase: '' | 'baseA' | 'baseB' = '';
        let lastMergedBase: '' | 'baseA' | 'baseB' = '';
        let hadStandalone = false;
        let activeTag = '';
        let fullText = '';
        let cursor = 0;
        let done = false;
        let lastView: OpenUIView | null = null;
        const tracked: TrackedAct[] = [];

        const bumpEpoch = async () => {
          await flushTurns(32);
          epoch += 1;
          for (const item of tracked) {
            if (!item.settled && item.launchEpoch < epoch) item.abortedByEpoch = true;
          }
        };

        const checkSettledActs = () => {
          for (const item of tracked) {
            if (!item.settled || !item.ack) continue;
            if (item.abortedByEpoch) {
              expect(item.ack.ok).toBe(false);
            }
          }
        };

        const launchAct = (kind: TrackedAct['kind'], nodeId: string, actKind: 'press' | 'edit', value: string) => {
          const launchEpoch = epoch;
          const record: TrackedAct = {
            id: nextActId++,
            kind,
            tag: activeTag,
            launchEpoch,
            abortedByEpoch: false,
            settled: false,
            ack: null,
            promise: Promise.resolve({ seq: 0, ok: false, error: '' }),
          };
          const promise = bridge.act(MSG, nodeId, actKind, value).then((ack) => {
            record.settled = true;
            record.ack = ack;
            return ack;
          });
          record.promise = promise;
          tracked.push(record);
          return record;
        };

        const startStandalone = async () => {
          standaloneSeq += 1;
          const tag = `s${standaloneSeq}`;
          const prevExisted = mode !== 'none';
          if (prevExisted) await bumpEpoch();
          mode = 'standalone';
          activeBase = '';
          lastMergedBase = '';
          hadStandalone = true;
          activeTag = tag;
          fullText = makeProgram(tag, `m_${tag}`);
          cursor = Math.min(fullText.length, rng.int(12, 45));
          done = false;
          lastView = bridge.view(MSG, fullText.slice(0, cursor), false);
          assertValidView(lastView);
        };

        const openGates = () => gates.filter((g) => !g.settled);

        const releaseOneGate = async (order: 'fifo' | 'lifo' | 'random', shouldReject: boolean) => {
          const live = openGates();
          if (!live.length) return;
          const gate =
            order === 'fifo' ? live[0]! : order === 'lifo' ? live.at(-1)! : live[rng.int(0, live.length - 1)]!;
          gate.settled = true;
          if (shouldReject) gate.reject(new Error(`gate-fail-${gate.id}`));
          else gate.resolve({ ok: true, id: gate.id });
          await flushTurns();
          checkSettledActs();
        };

        const settleEditBase = async (targetBase: 'baseA' | 'baseB', patch: string) => {
          const switched =
            (lastMergedBase !== '' && lastMergedBase !== targetBase) || (lastMergedBase === '' && hadStandalone);
          const freshAdopt = lastMergedBase === '' || lastMergedBase !== targetBase;
          if (switched) await bumpEpoch();
          mode = 'edit';
          activeBase = targetBase;
          activeTag = targetBase;
          fullText = patch;
          cursor = patch.length;
          done = true;
          lastView = bridge.view(MSG, fullText, true, targetBase);
          assertValidView(lastView);
          lastMergedBase = targetBase;
          hadStandalone = false;
          if (freshAdopt) {
            const expected = targetBase === 'baseA' ? expectedBaseAState : expectedBaseBState;
            const got = stateMap(lastView);
            for (const [k, v] of Object.entries(expected)) expect(got[k]).toEqual(v);
            const otherKey = targetBase === 'baseA' ? '$only_baseB' : '$only_baseA';
            expect(otherKey in got).toBe(false);
            if (switched) {
              expect(lastView.events).toEqual([]);
              expect(lastView.errors).toEqual([]);
            }
          }
        };

        const stepStreamChunk = async () => {
          if (mode === 'none') {
            await startStandalone();
            return;
          }
          if (done) return;
          cursor = Math.min(fullText.length, cursor + rng.int(15, 80));
          lastView = bridge.view(MSG, fullText.slice(0, cursor), false, activeBase);
          assertValidView(lastView);
          if (mode === 'edit') expect(lastView.nodes.every((n) => n.disabled)).toBe(true);
        };

        const stepSettle = async () => {
          if (mode === 'none') await startStandalone();
          if (mode === 'edit' && activeBase) {
            await settleEditBase(activeBase, fullText);
            return;
          }
          cursor = fullText.length;
          done = true;
          lastView = bridge.view(MSG, fullText, true, activeBase);
          assertValidView(lastView);
        };

        const stepSwitchBase = async () => {
          if (rng.bool(0.3)) {
            await startStandalone();
            return;
          }
          const targetBase: 'baseA' | 'baseB' = rng.bool() ? 'baseA' : 'baseB';
          patchSeq += 1;
          const patch = makePatch(targetBase, patchSeq);
          if (rng.bool(0.5)) {
            if (done || tracked.some((t) => !t.settled && !t.abortedByEpoch)) await bumpEpoch();
            mode = 'edit';
            activeBase = targetBase;
            activeTag = targetBase;
            fullText = patch;
            cursor = Math.min(patch.length, rng.int(4, 15));
            done = false;
            lastView = bridge.view(MSG, fullText.slice(0, cursor), false, targetBase);
            assertValidView(lastView);
            expect(lastView.nodes.every((n) => n.disabled)).toBe(true);
          } else {
            await settleEditBase(targetBase, patch);
          }
        };

        const stepInterleavedView = () => {
          if (mode === 'none') return;
          const v = bridge.view(MSG, fullText.slice(0, cursor), done, activeBase);
          assertValidView(v);
          lastView = v;
          const headAct = tracked.find((t) => !t.settled);
          if (headAct && headAct.kind === 'errGo' && headAct.launchEpoch === epoch && openGates().length > 0 && done) {
            expect(v.errors.some((e) => e.message.includes('sim-boom'))).toBe(true);
          }
        };

        const stepLaunchActs = async () => {
          if (mode === 'none' || !lastView) return;
          const goId = findNodeId(lastView, 'go');
          const errId = findNodeId(lastView, 'errGo');
          const count = rng.int(1, 3);
          for (let k = 0; k < count; k++) {
            const pickErr = rng.bool(0.35) && errId;
            const targetId = pickErr ? errId : goId;
            if (!targetId) continue;
            launchAct(pickErr ? 'errGo' : 'go', targetId, 'press', '');
          }
          await flushTurns(10);
          checkSettledActs();
        };

        const stepEditField = async (step: number) => {
          if (mode === 'none' || !lastView) return;
          const fieldId = findNodeId(lastView, rng.bool() ? 'bound' : 'unbound');
          if (!fieldId) return;
          const wasStreaming = !done;
          const rec = launchAct('edit', fieldId, 'edit', `typed-${step}`);
          await flushTurns(10);
          if (wasStreaming && mode === 'standalone' && openGates().length === 0) {
            expect(rec.settled).toBe(true);
            expect(rec.ack?.ok).toBe(false);
          }
          checkSettledActs();
        };

        const stepReset = async () => {
          if (mode === 'none' || !done || !lastView) return;
          const resetId = findNodeId(lastView, 'resetBtn');
          if (!resetId) return;
          const hadPending = openGates().length > 0;
          const rec = launchAct('reset', resetId, 'press', '');
          await flushTurns(10);
          if (!hadPending && rec.settled && rec.ack?.ok) {
            const v = bridge.view(MSG, fullText, true, activeBase);
            assertValidView(v);
            const st = stateMap(v);
            expect(st.$after).toBe('none');
            expect(st.$shared).toBe(`${activeTag}-shared`);
          }
          checkSettledActs();
        };

        const stepForget = async () => {
          if (mode === 'none') return;
          await bumpEpoch();
          bridge.forget(MSG);
          mode = 'none';
          activeBase = '';
          lastMergedBase = '';
          hadStandalone = false;
          activeTag = '';
          fullText = '';
          cursor = 0;
          done = false;
          lastView = null;
          while (openGates().length > 0) await releaseOneGate('fifo', rng.bool(0.5));
          checkSettledActs();
        };

        const ops: readonly ((step: number) => void | Promise<void>)[] = [
          stepStreamChunk,
          stepSettle,
          stepSwitchBase,
          stepInterleavedView,
          stepLaunchActs,
          stepLaunchActs,
          () => releaseOneGate(rng.pick(['fifo', 'lifo', 'random'] as const), rng.bool(0.35)),
          stepEditField,
          stepReset,
          stepForget,
        ];

        // Start every schedule with a standalone stream.
        await startStandalone();

        for (let step = 0; step < 50; step++) {
          await ops[rng.int(0, ops.length - 1)]!(step);
          // After every single step, ensure baseA and baseB were never mutated by edit sessions.
          expect(stateMap(bridge.view('baseA', baseAProg, true))).toEqual(expectedBaseAState);
          expect(stateMap(bridge.view('baseB', baseBProg, true))).toEqual(expectedBaseBState);
          expect(overlapDetected).toBe(false);
        }

        // Drain any remaining pending gates at schedule end and verify all tracked acts settle cleanly.
        for (let guard = 0; guard < 100 && tracked.some((t) => !t.settled); guard++) {
          if (openGates().length > 0) {
            await releaseOneGate(rng.pick(['fifo', 'lifo', 'random'] as const), rng.bool(0.5));
          } else {
            await flushTurns(10);
          }
        }
        await Promise.all(tracked.map((t) => t.promise));
        checkSettledActs();
        expect(activeTools).toBe(0);
        expect(overlapDetected).toBe(false);
      });
    }
  });
});

// ─── 2. Focused seeded DST invariant suites ───

describe('simulation: focused concurrency, epoch, actionErrors, and adopt invariants', () => {
  test('concurrent act() calls execute strictly serially across FIFO, LIFO, and random gate release orders (25 seeds)', async () => {
    for (let seed = 101; seed <= 125; seed++) {
      await withSeedAsync(seed, 'serial act execution', async (rng) => {
        let active = 0;
        const started: string[] = [];
        const finished: string[] = [];
        const gates: Gate[] = [];
        let gateId = 1;

        const bridge = createOpenUIBridge({
          library: simLibrary,
          verify: true,
          tools: async (tool, args) => {
            expect(active).toBe(0);
            active += 1;
            const label = `${tool}:${String(args.step)}`;
            started.push(label);
            const g = createGate(gateId++, tool, args);
            gates.push(g);
            try {
              return await g.promise;
            } finally {
              finished.push(label);
              active -= 1;
            }
          },
        });

        const prog = [
          '$step = "0"',
          'root = Stack([Text($step), b1, b2, b3, inp])',
          'inp = Input("step", "Step", $step)',
          'm1 = Mutation("m1", {step: $step})',
          'm2 = Mutation("m2", {step: $step})',
          'm3 = Mutation("m3", {step: $step})',
          'b1 = Button("B1", Action([@Run(m1), @Set($step, "1")]))',
          'b2 = Button("B2", Action([@Run(m2), @Set($step, "2")]))',
          'b3 = Button("B3", Action([@Run(m3), @Set($step, "3")]))',
          '',
        ].join('\n');

        const view = bridge.view('m', prog, true);
        const ids = [findNodeId(view, 'b1')!, findNodeId(view, 'b2')!, findNodeId(view, 'b3')!];
        const inpId = findNodeId(view, 'inp')!;

        // Launch 3 concurrent mutation presses + an interleaved form edit in the queue.
        let settledCount = 0;
        const promises = [
          bridge.act('m', ids[0]!, 'press', ''),
          bridge.act('m', ids[1]!, 'press', ''),
          bridge.act('m', inpId, 'edit', 'edited'),
          bridge.act('m', ids[2]!, 'press', ''),
        ].map((p) =>
          p.then((ack) => {
            settledCount += 1;
            return ack;
          }),
        );
        await flushTurns(10);

        // Only the first tool call may have entered before its gate resolves.
        expect(started.length).toBe(1);
        expect(active).toBe(1);

        let expectedFinished = 0;
        for (let guard = 0; guard < 100 && settledCount < promises.length; guard++) {
          const open = gates.filter((g) => !g.settled);
          // Because execution is strictly serial, at most 1 gate is open at any moment.
          expect(open.length).toBeLessThanOrEqual(1);
          if (open.length === 1) {
            const g = open[0]!;
            g.settled = true;
            const fail = rng.bool(0.35);
            if (fail) g.reject(new Error(`fail-${g.id}`));
            else g.resolve({ ok: true });
            expectedFinished += 1;
            await flushTurns(10);
            expect(finished.length).toBe(expectedFinished);
            // Interleaved view() must always remain valid.
            assertValidView(bridge.view('m', prog, true));
          } else {
            await flushTurns(10);
          }
        }

        const acks = await Promise.all(promises);
        // Edit always succeeded in slot 3, and every started tool finished before the next began.
        expect(acks[2]!.ok).toBe(true);
        expect(started.length).toBe(3);
        expect(finished).toEqual(started);
        expect(active).toBe(0);
        // Slot 4 (m3) observed the edit ("edited") written by slot 3 before m3 started.
        expect(started[2]).toBe('m3:edited');

        // Also run two independent sessions concurrently so multiple gates are open at once
        // and released in FIFO, LIFO, or random order while per-session serialization holds.
        const perSessionActive = new Map<string, number>();
        const multiGates: Gate[] = [];
        let mgId = 1;
        const multiBridge = createOpenUIBridge({
          library: simLibrary,
          verify: true,
          tools: async (tool, args) => {
            const sessionKey = String(args.sess);
            const cur = perSessionActive.get(sessionKey) ?? 0;
            expect(cur).toBe(0);
            perSessionActive.set(sessionKey, cur + 1);
            const g = createGate(mgId++, tool, args);
            multiGates.push(g);
            try {
              return await g.promise;
            } finally {
              perSessionActive.set(sessionKey, (perSessionActive.get(sessionKey) ?? 1) - 1);
            }
          },
        });
        const va = multiBridge.view('sa', makeSessProg('sa'), true);
        const vb = multiBridge.view('sb', makeSessProg('sb'), true);
        let multiSettled = 0;
        const multiPromises = [
          multiBridge.act('sa', findNodeId(va, 'b1')!, 'press', ''),
          multiBridge.act('sa', findNodeId(va, 'b2')!, 'press', ''),
          multiBridge.act('sb', findNodeId(vb, 'b1')!, 'press', ''),
          multiBridge.act('sb', findNodeId(vb, 'b2')!, 'press', ''),
        ].map((p) =>
          p.then((ack) => {
            multiSettled += 1;
            return ack;
          }),
        );
        await flushTurns(10);
        // Both sessions may have 1 active gate each (2 total), never 2 on the same session.
        expect(multiGates.filter((g) => !g.settled).length).toBe(2);
        const order = rng.pick(['fifo', 'lifo', 'random'] as const);
        for (let guard = 0; guard < 100 && multiSettled < multiPromises.length; guard++) {
          const open = multiGates.filter((g) => !g.settled);
          if (open.length > 0) {
            const g =
              order === 'fifo' ? open[0]! : order === 'lifo' ? open.at(-1)! : open[rng.int(0, open.length - 1)]!;
            g.settled = true;
            if (rng.bool(0.3)) g.reject(new Error(`multi-fail-${g.id}`));
            else g.resolve({ ok: true });
          }
          await flushTurns(10);
        }
        await Promise.all(multiPromises);
        expect(perSessionActive.get('sa')).toBe(0);
        expect(perSessionActive.get('sb')).toBe(0);
      });
    }
  });

  test('suspended acts across stream reset, base switch, and forget() resolve { ok: false } without mutating or leaking into the new epoch (30 seeds)', async () => {
    const resetKinds = ['stream-reset', 'base-switch', 'forget'] as const;
    for (let seed = 201; seed <= 230; seed++) {
      await withSeedAsync(seed, 'epoch isolation', async (rng) => {
        const kind = resetKinds[seed % resetKinds.length]!;
        const gates: Gate[] = [];
        let gateId = 1;
        const bridge = createOpenUIBridge({
          library: simLibrary,
          verify: true,
          tools: async (tool, args) => {
            const g = createGate(gateId++, tool, args);
            gates.push(g);
            return g.promise;
          },
        });

        const oldProg = [
          '$poison = "clean"',
          'root = Stack([Text($poison), go, errGo])',
          'mOld = Mutation("oldTool", {})',
          'go = Button("Go", Action([@Run(mOld), @Set($poison, "leaked"), @ToAssistant("leaked-ev")]))',
          'errGo = Button("Err", Action([@Set($poison, @Boom()), @Run(mOld), @Set($poison, "leaked")]))',
          '',
        ].join('\n');
        const newProg = ['$fresh = "ok"', 'root = Stack([Text($fresh)])', ''].join('\n');

        let pending: Promise<OpenUIAck>[] = [];

        if (kind === 'stream-reset') {
          const v1 = bridge.view('s', oldProg, true);
          const goId = findNodeId(v1, 'go')!;
          pending = [bridge.act('s', goId, 'press', ''), bridge.act('s', goId, 'press', '')];
          await flushTurns();
          // Trigger stream reset to a different standalone program.
          const v2 = bridge.view('s', newProg, true);
          assertValidView(v2);
        } else if (kind === 'base-switch') {
          bridge.view('b1', oldProg, true);
          bridge.view('b2', newProg, true);
          const e1 = bridge.view('e', 'note = Text("p1")\n', true, 'b1');
          const targetId = findNodeId(e1, rng.bool() ? 'errGo' : 'go')!;
          pending = [bridge.act('e', targetId, 'press', ''), bridge.act('e', findNodeId(e1, 'go')!, 'press', '')];
          await flushTurns();
          // Switch edit session to base b2.
          const e2 = bridge.view('e', 'note = Text("p2")\n', true, 'b2');
          assertValidView(e2);
        } else {
          const v1 = bridge.view('f', oldProg, true);
          const targetId = findNodeId(v1, rng.bool() ? 'errGo' : 'go')!;
          pending = [bridge.act('f', targetId, 'press', ''), bridge.act('f', findNodeId(v1, 'go')!, 'press', '')];
          await flushTurns();
          bridge.forget('f');
          // Recreate fresh session under same message id.
          const v2 = bridge.view('f', newProg, true);
          assertValidView(v2);
        }

        // Release all open gates (randomly succeeding or rejecting).
        while (gates.some((g) => !g.settled)) {
          const g = gates.find((x) => !x.settled)!;
          g.settled = true;
          if (rng.bool()) g.reject(new Error('old-epoch-error'));
          else g.resolve({ ok: true });
          await flushTurns();
        }

        const acks = await Promise.all(pending);
        for (const ack of acks) {
          expect(ack.ok).toBe(false);
          expect(ack.error).not.toBe('');
        }

        const finalView =
          kind === 'stream-reset'
            ? bridge.view('s', newProg, true)
            : kind === 'base-switch'
              ? bridge.view('e', 'note = Text("p2")\n', true, 'b2')
              : bridge.view('f', newProg, true);
        assertValidView(finalView);
        expect(stateMap(finalView).$poison).not.toBe('leaked');
        expect(finalView.events).toEqual([]);
        expect(finalView.errors).toEqual([]);
      });
    }
  });

  test('interleaved view() calls during in-flight act() never drain or hide actionErrors (20 seeds)', async () => {
    for (let seed = 301; seed <= 320; seed++) {
      await withSeedAsync(seed, 'interleaved view actionErrors', async (rng) => {
        const gates: Gate[] = [];
        let gateId = 1;
        const bridge = createOpenUIBridge({
          library: simLibrary,
          verify: true,
          tools: async (tool, args) => {
            const g = createGate(gateId++, tool, args);
            gates.push(g);
            return g.promise;
          },
        });

        const prog = [
          '$x = "init"',
          'root = Stack([Text($x), errBtn, okBtn])',
          'm = Mutation("save", {})',
          'errBtn = Button("Err", Action([@Set($x, @Boom()), @Run(m)]))',
          'okBtn = Button("Ok", @Set($x, "clean"))',
          '',
        ].join('\n');

        const v0 = bridge.view('m', prog, true);
        const errId = findNodeId(v0, 'errBtn')!;
        const okId = findNodeId(v0, 'okBtn')!;

        const actPromise = bridge.act('m', errId, 'press', '');
        await flushTurns();

        // Interleave 1..6 view() calls while the mutation is suspended.
        const viewCount = rng.int(1, 6);
        for (let i = 0; i < viewCount; i++) {
          const mid = bridge.view('m', prog, true);
          assertValidView(mid);
          expect(mid.errors.some((e) => e.message.includes('sim-boom'))).toBe(true);
        }

        // Resolve or reject the gate and confirm actionErrors persist afterwards.
        const shouldFail = rng.bool();
        const gate = gates[0]!;
        gate.settled = true;
        if (shouldFail) gate.reject(new Error('mut-fail'));
        else gate.resolve({ ok: true });

        const ack = await actPromise;
        expect(ack.ok).toBe(!shouldFail);

        const after1 = bridge.view('m', prog, true);
        const after2 = bridge.view('m', prog, true);
        assertValidView(after1);
        assertValidView(after2);
        expect(after1.errors.some((e) => e.message.includes('sim-boom'))).toBe(true);
        expect(after2.errors.some((e) => e.message.includes('sim-boom'))).toBe(true);
        if (shouldFail) {
          expect(after1.errors.some((e) => e.message.includes('mut-fail'))).toBe(true);
        }

        // Next clean press clears actionErrors.
        const cleanAck = await bridge.act('m', okId, 'press', '');
        expect(cleanAck.ok).toBe(true);
        const cleaned = bridge.view('m', prog, true);
        assertValidView(cleaned);
        expect(cleaned.errors.some((e) => e.message.includes('sim-boom'))).toBe(false);
      });
    }
  });

  test('exportState -> adopt preserves exact state across repeated base switches without leaking prior base variables (20 seeds)', async () => {
    for (let seed = 401; seed <= 420; seed++) {
      await withSeedAsync(seed, 'exportState -> adopt', async (rng) => {
        const bridge = createOpenUIBridge({ library: simLibrary, verify: true });
        const bases = ['alpha', 'beta', 'gamma'] as const;
        const progs: Record<string, string> = {};
        const expectedStates: Record<string, Record<string, unknown>> = {};
        const expectedNotes: Record<string, string> = {};

        for (const name of bases) {
          const prog = [
            `$only_${name} = "${name}-0"`,
            `$common = "${name}-common"`,
            `root = Stack([Form("f", [b, u, act]), Text($only_${name}), Text($common)])`,
            `b = Input("b", "B", $only_${name})`,
            `u = Input("u", "U", "${name}-u0")`,
            `act = Button("Act", @Set($common, "${name}-mut-${seed}"))`,
            '',
          ].join('\n');
          progs[name] = prog;
          const v = bridge.view(name, prog, true);
          const val = `${name}-edited-${rng.int(10, 99)}`;
          const note = `${name}-note-${rng.int(10, 99)}`;
          expect((await bridge.act(name, findNodeId(v, 'b')!, 'edit', val)).ok).toBe(true);
          expect((await bridge.act(name, findNodeId(v, 'u')!, 'edit', note)).ok).toBe(true);
          if (rng.bool()) {
            expect((await bridge.act(name, findNodeId(v, 'act')!, 'press', '')).ok).toBe(true);
          }
          expectedStates[name] = stateMap(bridge.view(name, prog, true));
          expectedNotes[name] = note;
        }

        // Start edit session as standalone with its own dirty state first, then bounce across bases.
        const standalone = '$standaloneOnly = "dirty"\nroot = Stack([Text($standaloneOnly)])\n';
        bridge.view('edit', standalone, true);

        let patchNum = 0;
        let prevBase: (typeof bases)[number] | null = null;
        let lastEditLocal = '';
        for (let step = 0; step < 8; step++) {
          const target = rng.pick(bases);
          patchNum += 1;
          const patched = bridge.view('edit', `extra = Text("p-${patchNum}")\n`, true, target);
          assertValidView(patched);
          const got = stateMap(patched);
          expect('$standaloneOnly' in got).toBe(false);
          for (const other of bases) {
            if (other !== target) expect(`$only_${other}` in got).toBe(false);
          }
          if (target !== prevBase) {
            // Switching bases (or moving from standalone) adopts exact base state.
            expect(got).toEqual(expectedStates[target]!);
            const uRow = patched.form.find((r) => r.name === 'u');
            expect(uRow?.value).toBe(expectedNotes[target]!);
          } else {
            // Revising a patch over the same base preserves the edit session's local state.
            expect(got[`$only_${target}`]).toBe(lastEditLocal);
          }
          prevBase = target;

          // Mutate the edit session and confirm the base session stays untouched.
          lastEditLocal = `edit-local-${step}`;
          expect((await bridge.act('edit', findNodeId(patched, 'b')!, 'edit', lastEditLocal)).ok).toBe(true);
          expect(stateMap(bridge.view(target, progs[target]!, true))).toEqual(expectedStates[target]!);
        }
      });
    }
  });
});
