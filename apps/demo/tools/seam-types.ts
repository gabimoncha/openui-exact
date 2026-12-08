// A type-only check, run by `bun run check` through tsrs: the shapes Exact
// generates from openui-exact's Contract (app.contract.d.ts) must equal the
// package's TypeScript twins, field for field. TypeScript lets an object with
// an extra field pass as its shape, and Exact refuses that answer at run time,
// so each pair is compared in both directions.
import type { OpenUIAck, OpenUIStream, OpenUIView } from 'openui-exact';
import type { Result } from '../app.contract.d.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const ok = <T extends true>(): T => true as T;

export const seam = [
  ok<Same<Result<'openuiView'>, OpenUIView>>(),
  ok<Same<Result<'openuiStream'>, OpenUIStream>>(),
  ok<Same<Result<'openuiAct'>, OpenUIAck>>(),
];
