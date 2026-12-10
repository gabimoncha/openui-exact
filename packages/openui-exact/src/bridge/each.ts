// Pure `@Each` AST inspection, item substitution, and per-row evaluation memo.
// Keeps incremental streaming renders from re-evaluating unchanged `@Each` rows
// while preserving exact parity with whole-tree evaluation.
import {
  evaluate,
  evaluateElementProps,
  isElementNode,
  type ASTNode,
  type ElementNode,
  type evaluateRoot,
} from '@openuidev/lang-core';
import { MAX_EVALUATIONS } from './guard.ts';

export type CompNode = Extract<ASTNode, { k: 'Comp' }>;
/** An `@Each` around a component call: its list, its item's name, and the id of its template's top call. */
export type EachScope = { items: ASTNode; name: string; top: string };

export const isComp = (value: unknown): value is CompNode =>
  !!value && typeof value === 'object' && (value as { k?: unknown }).k === 'Comp';

/**
 * The parsed (not yet evaluated) source of the component with `componentId`:
 * an element, or a component call inside `@Each` templates, with those
 * `@Each`s, outermost first.
 */
export function sourceOf(
  root: ElementNode | null,
  componentId: string,
): { node: ElementNode | CompNode; eaches: EachScope[] } | null {
  if (!root || !componentId) return null;
  const visit = (value: unknown, eaches: EachScope[]): { node: ElementNode | CompNode; eaches: EachScope[] } | null => {
    if (!value || typeof value !== 'object') return null;
    if (isElementNode(value) && value.componentId === componentId) return { node: value, eaches };
    if (isComp(value)) {
      if (value.componentId === componentId) return { node: value, eaches };
      if (value.name === 'Each' && value.args.length >= 3) {
        const [items, name, template] = value.args as [ASTNode, ASTNode, ASTNode];
        const scope = {
          items,
          name: name.k === 'Ref' ? name.n : name.k === 'Str' ? name.v : '',
          top: isComp(template) ? (template.componentId ?? '') : '',
        };
        return visit(items, eaches) ?? visit(template, [...eaches, scope]);
      }
    }
    for (const item of Array.isArray(value) ? value : Object.values(value)) {
      const hit = visit(item, eaches);
      if (hit) return hit;
    }
    return null;
  };
  return visit(root, []);
}

/** A JSON value as the literal that writes it. */
export function literal(value: unknown): ASTNode {
  if (value === null || value === undefined) return { k: 'Null' };
  if (typeof value === 'string') return { k: 'Str', v: value };
  if (typeof value === 'number') return { k: 'Num', v: value };
  if (typeof value === 'boolean') return { k: 'Bool', v: value };
  if (Array.isArray(value)) return { k: 'Arr', els: value.map(literal) };
  return { k: 'Obj', entries: Object.entries(value as object).map(([key, item]) => [key, literal(item)]) };
}

/** `ast` with each reference to an `@Each` item in `scope` replaced by the item, as lang-core's `@Each` does. */
export function substitute(ast: unknown, scope: Map<string, unknown>): unknown {
  if (!scope.size || !ast || typeof ast !== 'object') return ast;
  if (Array.isArray(ast)) return ast.map((item) => substitute(item, scope));
  const node = ast as { k?: unknown; n?: unknown };
  if (node.k === 'Ref' && typeof node.n === 'string' && scope.has(node.n)) return literal(scope.get(node.n));
  return Object.fromEntries(Object.entries(ast).map(([key, item]) => [key, substitute(item, scope)]));
}

/** Expression kinds that compute a value from their operands alone. */
const PURE = new Set([
  'Str',
  'Num',
  'Bool',
  'Null',
  'Ph',
  'Arr',
  'Obj',
  'Member',
  'Index',
  'BinOp',
  'UnaryOp',
  'Ternary',
]);

/**
 * Whether `ast` reads nothing but its operands, the references `refs` allows,
 * and, with `components`, calls of those components: no state, query, function
 * or action, so its value stays while they stay.
 */
export function pure(ast: unknown, refs: (kind: string, name: string) => boolean, components?: object): boolean {
  if (!ast || typeof ast !== 'object') return true;
  if (Array.isArray(ast)) return ast.every((item) => pure(item, refs, components));
  const node = ast as { k?: unknown; n?: unknown; name?: unknown; args?: unknown; mappedProps?: object };
  if (typeof node.k !== 'string') return false;
  if (node.k === 'Ref' || node.k === 'StateRef' || node.k === 'RuntimeRef') return refs(node.k, String(node.n));
  if (node.k === 'Comp') {
    // A component call holds its arguments twice: in order, and named by prop.
    return (
      !!components &&
      !!node.mappedProps &&
      Object.hasOwn(components, String(node.name)) &&
      pure(node.args, refs, components) &&
      pure(Object.values(node.mappedProps), refs, components)
    );
  }
  if (!PURE.has(node.k)) return false;
  for (const key in node)
    if (key !== 'k' && !pure((node as Record<string, unknown>)[key], refs, components)) return false;
  return true;
}

export type EvalCtx = Parameters<typeof evaluateRoot>[1];
/** Evaluated `@Each` rows by template, then by position and item, from one render to the next. */
export type EachMemo = Map<string, Map<string, unknown>>;
const EACH_ITEMS = '\u0000each';

/**
 * A template's key. A component call holds its arguments twice, in order and
 * named by prop, and lang-core evaluates the named ones, so the ordered ones
 * are left out: with both, the key doubles at each level of nesting.
 */
const templateKey = (args: ASTNode[]) =>
  JSON.stringify(args, function (this: { mappedProps?: unknown }, key, value: unknown) {
    return key === 'args' && this.mappedProps ? undefined : value;
  });

/**
 * `root` with each `@Each` whose template reads only its item replaced by its
 * evaluated rows: a row whose item and template are unchanged since the last
 * render is the same object, and only new or changed rows evaluate. lang-core
 * evaluates every row of every `@Each` again on each chunk, and a list that
 * streams in grows by a row or two per chunk. A row is the element lang-core's
 * own evaluation gives, marked as having no dynamic props so the evaluator
 * passes it through. An `@Each` that fails or reports an error is left to
 * lang-core.
 */
export function reuseEaches(root: ElementNode, evalCtx: EvalCtx, memo: EachMemo, next: EachMemo): ElementNode {
  const { ctx } = evalCtx;
  const components = (evalCtx.library as { components: object }).components;
  const errors = evalCtx.errors ?? [];
  // The rows kept for the next render; past MAX_EVALUATIONS, lang-core evaluates the rest.
  let kept = 0;
  const each = (node: CompNode): unknown[] | null => {
    if (node.args.length < 3) return null;
    const [items, name, template] = node.args as [ASTNode, ASTNode, ASTNode];
    const item = name.k === 'Ref' ? name.n : name.k === 'Str' ? name.v : '';
    if (!item || !pure(items, () => true) || !pure(template, (k, n) => k === 'Ref' && n === item, components)) {
      return null;
    }
    const reported = errors.length;
    const rows: unknown[] = [];
    try {
      // A list that fails or reports an error is left to lang-core, which reports it once.
      const list = evaluate(items, ctx);
      if (!Array.isArray(list) || errors.length !== reported || kept + list.length > MAX_EVALUATIONS) {
        errors.length = reported;
        return null;
      }
      kept += list.length;
      const key = templateKey(node.args.slice(1));
      const old = memo.get(key);
      let fresh = next.get(key);
      if (!fresh) next.set(key, (fresh = new Map()));
      for (let i = 0; i < list.length; i++) {
        const value = list[i];
        const id = `${i}\u0001${JSON.stringify(value)}`;
        let row = old?.get(id) ?? fresh.get(id);
        if (row === undefined) {
          const before = errors.length;
          const single = evaluate(
            { k: 'Comp', name: 'Each', args: [{ k: 'Ref', n: EACH_ITEMS }, name, template] } as ASTNode,
            { ...ctx, resolveRef: (ref: string) => (ref === EACH_ITEMS ? [value] : ctx.resolveRef(ref)) },
            { library: evalCtx.library },
          ) as unknown[];
          row = single[0];
          if (isElementNode(row)) row = { ...evaluateElementProps(row, evalCtx), hasDynamicProps: false };
          if (errors.length !== before) {
            rows.push(row);
            continue;
          }
        }
        fresh.set(id, row);
        rows.push(row);
      }
    } catch {
      errors.length = reported;
      return null;
    }
    return rows;
  };
  const prop = (value: unknown): unknown => {
    if (isComp(value)) return value.name === 'Each' ? (each(value) ?? value) : value;
    if (Array.isArray(value)) {
      const out = value.map(prop);
      return out.some((item, i) => item !== value[i]) ? out : value;
    }
    return isElementNode(value) ? element(value) : value;
  };
  const element = (el: ElementNode): ElementNode => {
    if (el.hasDynamicProps === false) return el;
    let props: Record<string, unknown> | null = null;
    for (const name in el.props) {
      const value = prop(el.props[name]);
      if (value !== el.props[name]) (props ??= { ...el.props })[name] = value;
    }
    return props ? { ...el, props } : el;
  };
  return element(root);
}
