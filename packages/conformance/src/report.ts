// A bunfig.toml test preload: an afterAll here runs once, after every test
// file, and prints the conformance pass and ratchet table.
import { afterAll } from 'bun:test';
import { table } from './ratchet.ts';

afterAll(() => {
  const out = table();
  if (out) console.log(out);
});
