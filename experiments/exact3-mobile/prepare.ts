// Exact 3 can't admit lang-core's dynamic property accesses. Use the same
// parser and renderer at build time, and ship only this reply's typed data.
import { createParser, evaluate, isElementNode, type ActionPlan, type ASTNode } from '@openuidev/lang-core';
import { pairs } from '../../apps/server/booking.ts';
import { films, program } from '../../apps/server/movie-program.ts';
import { createOpenUIBridge, defaultLibrary, type OpenUIView } from '../../packages/openui-exact/src/index.ts';
import type { Expression, Interaction } from './selection.ts';

function expression(node: ASTNode): Expression {
  switch (node.k) {
    case 'Bool':
    case 'Num':
    case 'Str':
    case 'StateRef':
      return node;
    case 'Ternary':
      return { k: node.k, cond: expression(node.cond), yes: expression(node.then), no: expression(node.else) };
    case 'BinOp':
      if (node.op === '==' || node.op === '+' || node.op === '<') {
        return { k: node.k, op: node.op, left: expression(node.left), right: expression(node.right) };
      }
  }
  throw new Error(`Unsupported Movie Night expression: ${node.k}`);
}

function interactive(source: string, parts: string[]): Interaction {
  const { root, stateDeclarations } = createParser(defaultLibrary.spec.schema).parse(source);
  const children = root?.props.children;
  const svg = Array.isArray(children) && children.filter(isElementNode).find((child) => child.statementId === 'plan');
  if (!svg || svg.typeName !== 'InteractiveSvg') throw new Error('Expected the seat plan');
  const selected = svg.props.selected as ASTNode;
  if (selected.k !== 'StateRef' || !Array.isArray(svg.props.active)) throw new Error('Missing seat bindings');
  const action = evaluate(svg.props.action as ASTNode, {
    getState: (name) => stateDeclarations[name],
    resolveRef: () => null,
  }) as ActionPlan;
  const steps = action.steps.map((step) => {
    if (step.type !== 'set' || stateDeclarations[step.target] !== false) throw new Error('Expected boolean Set steps');
    return { target: step.target, valueAST: expression(step.valueAST) };
  });
  return { binding: selected.n, parts, steps, active: svg.props.active.map(expression) };
}

// Preserve the auditorium ordering and the actionable layers while using
// native buttons for the seats. Sold chairs have no action layer.
function auditorium(svg: OpenUIView['svg'][number]) {
  const rows = new Set(
    svg.shapes.filter((shape) => shape.kind === 'text' && /^[A-Z]$/.test(shape.text)).map((s) => s.text),
  );
  const parts = svg.parts.filter(Boolean);
  return {
    parts,
    rows: Array.from(rows, (letter) => ({
      letter,
      seats: Array.from({ length: 8 }, (_, i) => {
        const name = letter + (i + 1);
        return { name, available: parts.includes(name) };
      }),
    })),
  };
}

export function prepare(mood: keyof typeof films, chunks = program(mood, 'Tomorrow', [])) {
  const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
  const frames = [2, 4, chunks.length].map((end) => {
    const view = bridge.view('movie', chunks.slice(0, end).join('\n'), end === chunks.length);
    if (view.errors.length) throw new Error(JSON.stringify(view.errors));
    return view;
  });
  const svg = frames[2]!.svg.find((item) => item.node === 'root/plan');
  if (!svg) throw new Error('Missing seat drawing');
  const { rows, parts } = auditorium(svg);
  return {
    mood,
    price: films[mood].price,
    frames: frames.map((view) => {
      const label = (id: string) => view.nodes.find((node) => node.id === 'root/' + id)?.label ?? '';
      const showing = label('showing').replace(/\s+·\s+/g, ' · ');
      const ticket = showing.split(' · ').slice(0, 3).join(' · ');
      return { title: label('film'), pitch: label('pitch'), showing, ticket, rows: view.streaming ? [] : rows };
    }),
    interaction: interactive(chunks.join('\n'), parts),
  };
}

export function schedule() {
  const shows = (Object.keys(films) as (keyof typeof films)[]).map((mood) => prepare(mood));
  return { shows, pairs: [...pairs] as string[] };
}
