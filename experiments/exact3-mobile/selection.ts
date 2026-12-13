// The prepared InteractiveSvg is data. Ibex runs its Set steps in order.
// Only true boolean bindings cross calls. $pick is overwritten by every edit.
export type Expression =
  | { k: 'Num'; v: number }
  | { k: 'Bool'; v: boolean }
  | { k: 'Str'; v: string }
  | { k: 'StateRef'; n: string }
  | { k: 'Ternary'; cond: Expression; yes: Expression; no: Expression }
  | { k: 'BinOp'; op: '==' | '<' | '+'; left: Expression; right: Expression };

export type Interaction = {
  binding: string;
  parts: string[];
  steps: { target: string; valueAST: Expression }[];
  active: Expression[];
};

export function edit(plan: Interaction, previous: string[], tap: string) {
  if (!tap || !plan.parts.includes(tap)) throw new Error('Unavailable seat');
  const enabled = new Set(previous);
  function read(expr: Expression): string | number | boolean {
    switch (expr.k) {
      case 'Str':
      case 'Bool':
      case 'Num':
        return expr.v;
      case 'StateRef':
        return expr.n === plan.binding ? tap : enabled.has(expr.n);
      case 'Ternary':
        return read(expr.cond) ? read(expr.yes) : read(expr.no);
      case 'BinOp': {
        const a = read(expr.left);
        const b = read(expr.right);
        if (expr.op === '==') return a === b;
        if (typeof a !== 'number' || typeof b !== 'number') throw new Error('Expected two numbers');
        return expr.op === '+' ? a + b : a < b;
      }
    }
  }

  for (const step of plan.steps) {
    const next = read(step.valueAST);
    if (typeof next !== 'boolean') throw new Error('Expected a boolean seat binding');
    if (next) enabled.add(step.target);
    else enabled.delete(step.target);
  }
  // Match the renderer's part order even if the second seat was tapped first.
  const labels = plan.active.map(read);
  return { bindings: Array.from(enabled), active: plan.parts.filter((name) => labels.includes(name)) };
}
