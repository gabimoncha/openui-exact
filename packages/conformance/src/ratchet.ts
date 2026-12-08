// The ratchet: every imported case runs, and expected-failures.json lists the
// ones the bridge does not pass yet, each with its reason and owner.
//
// - An unlisted case that fails fails its test, with its diffs.
// - A listed case that passes fails its test too, so its owner removes the entry.
// - An entry that names no case fails the suite's last test.
//
// When the process exits, it prints one table: per suite, the cases that pass,
// the listed failures, and the skipped ones.
import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import * as z from 'zod';

export const OWNERS = ['W2 runtime', 'W4 forms', '1.1-only'] as const;

const Entry = z.strictObject({ reason: z.string().min(1), owner: z.enum(OWNERS) });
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

/** A case's result: the differences from what was expected; none means it passes. */
export type Diffs = string[];

export type CaseOptions = { timeout?: number };

/**
 * Registers one case of `suite` as a test. `run` returns the differences;
 * a throw counts as one difference.
 */
export function ratchetCase(suite: string, id: string, run: () => Diffs | Promise<Diffs>, options: CaseOptions = {}) {
  const key = `${suite}:${id}`;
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
export function skippedCase(suite: string, id: string, reason: string) {
  tally(suite).skipped += 1;
  test.skip(`${id} (skipped: ${reason})`, () => {});
}

/**
 * The suite's last test: every expected-failures entry of `suite` names one of
 * `ids`. Call it after registering the cases.
 */
export function ratchetEntriesExist(suite: string, ids: Iterable<string>) {
  const known = new Set([...ids].map((id) => `${suite}:${id}`));
  test(`every expected-failures entry of ${suite} names a case`, () => {
    const stale = Object.keys(expected).filter((key) => key.startsWith(`${suite}:`) && !known.has(key));
    expect(stale).toEqual([]);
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
