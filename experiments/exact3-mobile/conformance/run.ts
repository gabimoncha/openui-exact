// One case's parser calls, shared by Ibex (app.ts, the Exact entry) and Bun
// (cases.ts, the reference entry), so both sides make the same calls in the
// same order on the same parsers.
export type Step =
  | { op: 'parse'; text: string }
  | { op: 'push'; text: string; complete?: boolean }
  | { op: 'set'; text: string; complete?: boolean }
  | { op: 'result'; complete?: boolean };

/** The two factories of `@openuidev/lang-core` or `@openuidev/lang-core/exact`. */
export type Parsers<Schema> = {
  createParser(schema: Schema, rootName?: string): { parse(input: string): unknown };
  createStreamingParser(
    schema: Schema,
    rootName?: string,
  ): {
    push(chunk: string, complete?: boolean): unknown;
    set(fullText: string, complete?: boolean): unknown;
    getResult(complete?: boolean): unknown;
  };
};

/** Each step's whole ParseResult. Every step of a case shares one batch and one streaming parser. */
export function run<Schema>(parsers: Parsers<Schema>, schema: Schema, root: string, steps: Step[]): unknown[] {
  const batch = parsers.createParser(schema, root);
  const stream = parsers.createStreamingParser(schema, root);
  return steps.map((step) => {
    switch (step.op) {
      case 'parse':
        return batch.parse(step.text);
      case 'push':
        return stream.push(step.text, step.complete === true);
      case 'set':
        return stream.set(step.text, step.complete === true);
      case 'result':
        return stream.getResult(step.complete === true);
    }
  });
}
