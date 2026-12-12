// A type-only check, run by `bun run check` through tsc: what Exact generates
// from the demo's Contract (app.contract.d.ts) must equal openui-exact's
// TypeScript, which tools/gen-seam.ts generates from the same shapes.contract.
// For each source, the answer (`Result`) and the arguments (`Args`); and each
// named enum of the seam. TypeScript lets an object with an extra field pass as
// its shape, and Exact refuses that answer at run time, so each pair is
// compared in both directions.
import type {
  ActionKind,
  ChartKind,
  Direction,
  ErrorSeverity,
  ErrorSource,
  Family,
  FormFieldKind,
  Gap,
  NodeSurface,
  OpenUIAck,
  OpenUISourceArgs,
  OpenUIStream,
  OpenUIView,
  SvgShapeKind,
  TextRunKind,
  ViewType,
} from 'openui-exact/renderer';
import type * as App from '../app.contract.d.ts';

// Exact equality: TypeScript relates the two only when they are identical, so
// an extra optional key or an `any` on either side fails, as mutual
// assignability would let them pass.
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const ok = <T extends true>(): T => true as T;

export const seam = [
  ok<Same<App.Result<'openuiView'>, OpenUIView>>(),
  ok<Same<App.Result<'openuiStream'>, OpenUIStream>>(),
  ok<Same<App.Result<'openuiAct'>, OpenUIAck>>(),
  ok<Same<App.Args<'openuiView'>, OpenUISourceArgs['openuiView']>>(),
  ok<Same<App.Args<'openuiStream'>, OpenUISourceArgs['openuiStream']>>(),
  ok<Same<App.Args<'openuiAct'>, OpenUISourceArgs['openuiAct']>>(),
  ok<Same<App.ActionKind, ActionKind>>(),
  ok<Same<App.ChartKind, ChartKind>>(),
  ok<Same<App.Direction, Direction>>(),
  ok<Same<App.ErrorSeverity, ErrorSeverity>>(),
  ok<Same<App.ErrorSource, ErrorSource>>(),
  ok<Same<App.Family, Family>>(),
  ok<Same<App.FormFieldKind, FormFieldKind>>(),
  ok<Same<App.Gap, Gap>>(),
  ok<Same<App.NodeSurface, NodeSurface>>(),
  ok<Same<App.SvgShapeKind, SvgShapeKind>>(),
  ok<Same<App.TextRunKind, TextRunKind>>(),
  ok<Same<App.ViewType, ViewType>>(),
];
