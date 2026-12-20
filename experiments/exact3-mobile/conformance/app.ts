// Runs in Ibex: the Exact entry of lang-core, behind one string-in,
// string-out source. Arguments and the reply are JSON text; no code is evaluated.
import { createParser, createStreamingParser } from '@openuidev/lang-core/exact';
import { run, type Step } from './run';

export function conform(schema: string, root: string, steps: string): string {
  return JSON.stringify(
    run({ createParser, createStreamingParser }, JSON.parse(schema), root, JSON.parse(steps) as Step[]),
  );
}
