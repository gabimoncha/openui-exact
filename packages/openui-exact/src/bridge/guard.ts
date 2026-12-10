// Budgets that keep a hostile program from hanging or crashing the bridge
// (language.md §8.1: nothing a model writes crashes the client). lang-core's
// parser and evaluator recurse, so nesting past a few thousand levels
// overflows the stack, and references that double or `@Each`s that nest
// expand past any page.
//
// - Nesting: before parsing, a statement nested deeper than MAX_NESTING
//   brackets, or chaining more than MAX_CHAIN operators, is cut from the
//   program and reported as `too-deep`; the rest still renders.
// - Expansion: in a program with nested `@Each`s, evaluation stops after
//   MAX_EVALUATIONS component calls, and a page whose element uses exceed
//   MAX_USES draws nothing; both report `too-large`.
import type { OpenUIError } from '../schema.ts';

/** Bracket levels one statement may nest. Real pages stay under 30. */
export const MAX_NESTING = 256;
/** Operators (`+`, `!`, `.member`, …) one statement may chain. */
export const MAX_CHAIN = 2048;
/**
 * Component calls one evaluation may make. Release Hermes makes about 70 a
 * millisecond, and Exact refuses a data-module turn over 100 ms (a stream
 * message so refused is never retried), so the cap keeps a fan-out's turn
 * well under that. A page of nested `@Each`s a model writes makes a few hundred.
 */
export const MAX_EVALUATIONS = 3_000;
/** Element uses one page may expand to, counting each use of a shared statement. */
export const MAX_USES = 50_000;

export const guardError = (code: 'too-deep' | 'too-large', message: string, statementId = ''): OpenUIError => ({
  source: 'parser',
  code,
  statementId,
  component: '',
  path: '',
  message,
  hint: code === 'too-deep' ? 'nest less, or split the statement' : 'show fewer items',
  severity: 'error',
});

const OPERATORS = new Set(['+', '-', '*', '/', '%', '!', '&', '|', '<', '>', '=', '?']);
const isWord = (c: string | undefined) => !!c && /[\w$]/.test(c);

/**
 * Reads a growing program once, character by character, and keeps the ranges
 * of statements over budget. `program` gives the text to parse: the input
 * without those statements. Text that does not extend the last input starts
 * a new scan.
 */
export class NestingGuard {
  private text = '';
  private at = 0;
  private quote = '';
  private escaped = false;
  private depth = 0;
  private chain = 0;
  /** The chain of each enclosing expression, outermost first. */
  private outer: number[] = [];
  private comment = false;
  private start = 0;
  private bad = false;
  /** Cut statements: [start, end) and the reason; the last may still be open. */
  private cuts: { start: number; end: number; id: string; why: string }[] = [];

  /** The program without the statements over budget. */
  program(text: string): string {
    if (!text.startsWith(this.text)) this.reset();
    this.text = text;
    this.scan();
    if (!this.cuts.length) return text;
    let out = '';
    let from = 0;
    for (const cut of this.cuts) {
      out += text.slice(from, cut.start);
      from = cut.end === -1 ? text.length : cut.end;
    }
    return out + text.slice(from);
  }

  /** A `too-deep` error per cut statement. */
  errors(): OpenUIError[] {
    return this.cuts.map((cut) =>
      guardError('too-deep', `${cut.id || 'a statement'} ${cut.why}; it is left out`, cut.id),
    );
  }

  private reset(): void {
    this.text = '';
    this.at = 0;
    this.quote = '';
    this.escaped = false;
    this.depth = 0;
    this.chain = 0;
    this.outer = [];
    this.comment = false;
    this.start = 0;
    this.bad = false;
    this.cuts = [];
  }

  private flag(why: string): void {
    if (this.bad) return;
    this.bad = true;
    const id = /^\s*(\$?\w+)\s*=/.exec(this.text.slice(this.start, this.start + 200))?.[1] ?? '';
    this.cuts.push({ start: this.start, end: -1, id, why });
  }

  /**
   * Counts operators per expression: a comma starts the next list item or
   * argument, and a bracket opens an expression of its own, so a long list of
   * negative numbers is many short chains, and `1+1+…` or `!!…x` one long one.
   */
  private scan(): void {
    const text = this.text;
    for (; this.at < text.length; this.at++) {
      const c = text[this.at]!;
      if (this.comment) {
        if (c !== '\n') continue;
        this.comment = false;
      }
      if (this.quote) {
        if (this.escaped) this.escaped = false;
        else if (c === '\\') this.escaped = true;
        else if (c === this.quote) this.quote = '';
        continue;
      }
      // `//` comments and `.ident` chains need one character of lookahead;
      // wait at a chunk boundary so incremental scans match whole-string scans.
      if ((c === '/' || c === '.') && this.at + 1 === text.length) break;
      if (c === '"' || c === "'") this.quote = c;
      else if (c === '/' && text[this.at + 1] === '/') this.comment = true;
      else if (c === '(' || c === '[' || c === '{') {
        this.outer.push(this.chain);
        this.chain = 0;
        if (++this.depth > MAX_NESTING) this.flag(`nests deeper than ${MAX_NESTING} levels`);
      } else if (c === ')' || c === ']' || c === '}') {
        this.depth = Math.max(0, this.depth - 1);
        this.chain = this.outer.pop() ?? 0;
      } else if (c === ',') this.chain = 0;
      else if (c === '\n' && this.depth === 0) {
        // A statement ends at a newline outside brackets.
        if (this.bad) this.cuts.at(-1)!.end = this.at + 1;
        this.bad = false;
        this.chain = 0;
        this.outer = [];
        this.start = this.at + 1;
      } else if (OPERATORS.has(c) || (c === '.' && isWord(text[this.at + 1]) && !/\d/.test(text[this.at - 1] ?? ''))) {
        if (++this.chain > MAX_CHAIN) this.flag(`chains more than ${MAX_CHAIN} operators`);
      }
    }
  }
}

/** Thrown by a budget to stop lang-core's evaluator; the bridge catches it. */
export class TooLarge extends Error {
  constructor() {
    super(`evaluation passed ${MAX_EVALUATIONS} component calls`);
    this.name = 'TooLarge';
  }
}

/**
 * Wraps the evaluation context's `functions`, which lang-core's evaluator
 * looks up once per component call, to count the calls and stop past the
 * budget. `tripped` tells whether it stopped. Unarmed, it counts nothing.
 */
export function evaluationBudget<T extends object>(
  functions: T,
  armed: boolean,
): { functions: T; readonly tripped: boolean } {
  if (!armed) return { functions, tripped: false };
  let calls = 0;
  let tripped = false;
  const counted = new Proxy(functions, {
    getOwnPropertyDescriptor(target, key) {
      if (++calls > MAX_EVALUATIONS) {
        tripped = true;
        throw new TooLarge();
      }
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  return {
    functions: counted,
    get tripped() {
      return tripped;
    },
  };
}
