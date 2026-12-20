import {
  createStreamingParser,
  evaluate,
  isElementNode,
  parseMessage,
  type ASTNode,
  type ActionPlan,
} from '@openuidev/lang-core/exact';
import type { TypeScriptSources } from './app.contract';
import catalog from './catalog';

// Each native call starts in a fresh realm. Contract holds the latest prefix
// and the true seat bindings. Never cache either in module state.
function read(text: string, done: boolean) {
  if (text.length > 32768) throw new Error('Oversized reply');
  const parser = createStreamingParser(catalog.schema, 'Col');
  const { root, stateDeclarations, meta } = parser.set(parseMessage(text).content, done);
  const children = root?.props.children;
  if (!Array.isArray(children) || (done && (meta.incomplete || meta.errors.length || meta.unresolved.length))) {
    throw new Error('Incomplete reply');
  }
  const elements = children.filter(isElementNode);
  const label = (id: string) => {
    const value = elements.find((item) => item.statementId === id)?.props.text;
    return typeof value === 'string' ? value : '';
  };
  const plan = elements.find((item) => item.statementId === 'plan');
  const props = plan?.typeName === 'InteractiveSvg' ? plan.props : undefined;
  const labels = props?.labels;
  const parts: string[] = Array.isArray(labels) ? labels.filter((s) => typeof s === 'string' && s !== '') : [];
  if (done && (!label('film') || !label('showing') || (!label('plan') && !parts.length)))
    throw new Error('Missing seat plan');
  return { label, props, parts, stateDeclarations };
}

export const movie: TypeScriptSources['movie'] = (text, done) => {
  const { label, parts } = read(text, done);
  const showing = label('showing').replace(/\s+·\s+/g, ' · ');
  const rows =
    !done || !parts.length
      ? []
      : ['A', 'B', 'C', 'D'].map((letter) => ({
          letter,
          seats: Array.from({ length: 8 }, (_, i) => {
            const name = letter + (i + 1);
            return { name, available: parts.includes(name) };
          }),
        }));
  return {
    title: label('film'),
    pitch: label('pitch'),
    showing,
    ticket: showing.split(' · ').slice(0, 3).join(' · '),
    rows,
    notice: label('plan'),
  };
};

export const pick: TypeScriptSources['pick'] = (mood, text, bindings, tap) => {
  const { props, parts, stateDeclarations } = read(text, true);
  const offer = catalog.prices.find((entry) => entry.mood === mood);
  if (!offer || !props || !parts.includes(tap)) throw new Error('Unavailable seat');
  const selected = props.selected as ASTNode;
  if (selected.k !== 'StateRef' || !Array.isArray(props.active)) throw new Error('Missing seat bindings');
  const state = new Map(Object.entries(stateDeclarations));
  for (const key of bindings) if (state.get(key) === false) state.set(key, true);
  state.set(selected.n, tap);
  const context = { getState: (name: string) => state.get(name), resolveRef: () => null };
  const action = evaluate(props.action as ASTNode, context) as ActionPlan;
  const next: string[] = [];
  for (const step of action.steps) {
    if (step.type !== 'set' || typeof state.get(step.target) !== 'boolean') throw new Error('Expected a seat toggle');
    const value = evaluate(step.valueAST, context);
    if (typeof value !== 'boolean') throw new Error('Invalid seat state');
    state.set(step.target, value);
  }
  for (const [key, value] of state) if (value === true) next.push(key);
  const labels = props.active.map((expr: ASTNode) => evaluate(expr, context));
  const active = parts.filter((seat) => labels.includes(seat));
  const seats = active.join(' ');
  return {
    bindings: next,
    active,
    pair: catalog.pairs.includes(seats) ? seats : '',
    total: '$' + active.length * offer.price,
  };
};
