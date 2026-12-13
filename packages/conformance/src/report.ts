// A bunfig.toml test preload: an afterAll here runs once, after every test
// file. It prints the conformance pass and ratchet table, then fails the run
// when an expected-failures entry names no runnable case.
import { afterAll } from 'bun:test';
import { missingSuites, staleEntries, table } from './ratchet.ts';

afterAll(() => {
  const out = table();
  if (out) console.log(out);
  const missing = missingSuites(process.env.OPENUI_CONFORMANCE_GROUP);
  if (missing.length) throw new Error(`No conformance cases ran for: ${missing.join(', ')}`);
  const stale = staleEntries();
  if (stale.length) throw new Error(`expected-failures.json names no runnable case:\n  ${stale.join('\n  ')}`);
});
