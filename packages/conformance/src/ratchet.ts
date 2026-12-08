// The ratchet: every imported case runs, and expected-failures.json lists the
// ones the bridge does not pass yet, each with its reason, its owner, and the
// failure it is known for (`match`, a regular expression).
//
// - An unlisted case that fails fails its test, with its diffs.
// - A listed case fails its test when it passes (its owner removes the entry)
//   and when any of its diffs does not match `match`: a new or different
//   failure, such as an exception, is never hidden by an old entry.
// - After the run, src/report.ts fails it when an entry names a suite that does
//   not exist, or a case that is not a runnable case of a suite that ran.
//
// src/report.ts also prints one table: per suite, the cases that pass, the
// listed failures, and the skipped ones.
import { test } from 'bun:test';
import { resolve } from 'node:path';
import * as z from 'zod';

/** Who fixes a failure: a workstream, a 1.1 gap, or upstream (a lang-core bug we wait out). */
export const OWNERS = ['W0 contracts', 'W2 runtime', 'W4 forms', '1.1-only', 'upstream lang-core'] as const;

/** Every suite the conformance files register; an entry naming another suite is an error. */
export const SUITES = [
  'level1',
  'level2',
  'message',
  'sse',
  'prompt',
  'oracle-fixtures',
  'oracle-kotlin',
  'wenod-spec_1_1',
  'wenod-hostile',
  'iui-spec',
  'iui-replay',
  'iui-examples',
  'iui-prompt',
] as const;
export type Suite = (typeof SUITES)[number];

const Entry = z.strictObject({
  reason: z.string().min(1),
  owner: z.enum(OWNERS),
  /** Every diff of the case must match it. */
  match: z
    .string()
    .min(1)
    .refine((source) => {
      try {
        return new RegExp(source) instanceof RegExp;
      } catch {
        return false;
      }
    }, 'not a regular expression'),
});
export const ExpectedFailures = z.record(z.string().regex(/^[\w.-]+:.+$/), Entry);

export const EXPECTED_FAILURES = resolve(import.meta.dir, '../expected-failures.json');
export const expected: Record<string, z.infer<typeof Entry>> = ExpectedFailures.parse(
  await Bun.file(EXPECTED_FAILURES).json(),
);

type Tally = { pass: number; listed: number; skipped: number; failed: number };
const tallies = new Map<string, Tally>();
const tally = (suite: string): Tally => {
  let t = tallies.get(suite);
  if (!t) tallies.set(suite, (t = { pass: 0, listed: 0, skipped: 0, failed: 0 }));
  return t;
};
/** The keys of every case registered to run, skipped ones excluded. */
const runnable = new Set<string>();

/** A case's result: the differences from what was expected; none means it passes. */
export type Diffs = string[];

export type CaseOptions = { timeout?: number };

/**
 * Registers one case of `suite` as a test. `run` returns the differences;
 * a throw counts as one difference.
 */
export function ratchetCase(suite: Suite, id: string, run: () => Diffs | Promise<Diffs>, options: CaseOptions = {}) {
  const key = `${suite}:${id}`;
  if (runnable.has(key)) throw new Error(`two cases share the key ${key}`);
  runnable.add(key);
  const listed = expected[key];
  tally(suite);
  test(
    id,
    async () => {
      let diffs: Diffs;
      try {
        diffs = await run();
      } catch (error) {
        diffs = [`threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`];
      }
      const t = tally(suite);
      if (listed && diffs.length === 0) {
        t.failed += 1;
        throw new Error(`${key} passes now: remove it from expected-failures.json (owner: ${listed.owner})`);
      }
      if (listed) {
        const pattern = new RegExp(listed.match);
        const unexpected = diffs.filter((d) => !pattern.test(d));
        if (unexpected.length) {
          t.failed += 1;
          throw new Error(`${key} is listed for /${listed.match}/ but fails otherwise:\n  ${unexpected.join('\n  ')}`);
        }
        t.listed += 1;
        return;
      }
      if (diffs.length) {
        t.failed += 1;
        throw new Error(`${key}\n  ${diffs.join('\n  ')}`);
      }
      t.pass += 1;
    },
    options.timeout,
  );
}

/** Counts a case that cannot run yet, with the reason in the test name. */
export function skippedCase(suite: Suite, id: string, reason: string) {
  tally(suite).skipped += 1;
  test.skip(`${id} (skipped: ${reason})`, () => {});
}

/**
 * Entries that name no runnable case. An unknown suite is always reported; an
 * unknown case only for a suite that ran, since a partial run cannot see the rest.
 */
export function staleEntries(): string[] {
  const suites = new Set<string>(SUITES);
  return Object.keys(expected).flatMap((key) => {
    const suite = key.slice(0, key.indexOf(':'));
    if (!suites.has(suite)) return [`${key}: no suite ${suite}`];
    if (tallies.has(suite) && !runnable.has(key)) return [`${key}: no runnable case of that name`];
    return [];
  });
}

/**
 * The pass and ratchet table of every suite that ran. bun runs every test file
 * in one process, and src/report.ts (a bunfig preload) prints it once at the end.
 */
export function table(): string {
  if (tallies.size === 0) return '';
  const rows = [...tallies].sort(([a], [b]) => a.localeCompare(b));
  const total = rows.reduce(
    (sum, [, t]) => ({
      pass: sum.pass + t.pass,
      listed: sum.listed + t.listed,
      skipped: sum.skipped + t.skipped,
      failed: sum.failed + t.failed,
    }),
    { pass: 0, listed: 0, skipped: 0, failed: 0 },
  );
  const width = Math.max(5, ...rows.map(([suite]) => suite.length));
  const line = (name: string, t: Tally) =>
    `${name.padEnd(width)}  ${String(t.pass).padStart(5)}  ${String(t.listed).padStart(8)}  ${String(t.skipped).padStart(7)}  ${String(t.failed).padStart(6)}`;
  const out = [
    '',
    'conformance: pass and ratchet table (listed = known failure in expected-failures.json)',
    `${'suite'.padEnd(width)}   pass    listed  skipped  failed`,
    ...rows.map(([suite, t]) => line(suite, t)),
    line('total', total),
    '',
  ];
  return out.join('\n');
}
