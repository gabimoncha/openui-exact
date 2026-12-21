// Bundle only the runtime graph. lang-core's schema authoring and the Zod
// parameter descriptions run on the build machine, never in the app.
import { parseSync, Visitor } from 'oxc-parser';
import { resolve } from 'node:path';
import { PACKAGE } from './exact.ts';

function functionsOnly(path: string, text: string) {
  const { program, errors } = parseSync(path, text);
  if (errors.length) throw new Error(JSON.stringify(errors));
  const edits: [number, number, string][] = [];
  new Visitor({
    ImportDeclaration(node) {
      if (['../../lang', 'zod/v4'].includes(node.source.value)) edits.push([node.start, node.end, '']);
    },
    CallExpression(node) {
      if (node.callee.type !== 'Identifier' || node.callee.name !== 'defineFunction') return;
      const obj = node.arguments[0];
      if (obj?.type !== 'ObjectExpression') throw new Error('Expected a function definition');
      const fields = obj.properties.filter(
        (p) => p.type === 'Property' && p.key.type === 'Identifier' && ['name', 'fn'].includes(p.key.name),
      );
      if (fields.length !== 2) throw new Error('Expected name and implementation');
      edits.push([node.start, node.end, '{' + fields.map((p) => text.slice(p.start, p.end)).join(',') + '}']);
    },
  }).visit(program);
  for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0])) {
    text = text.slice(0, start) + replacement + text.slice(end);
  }
  const formats = JSON.stringify(resolve(PACKAGE, '../openui-exact-ibex/format.ts'));
  if (path.endsWith('/dates.ts'))
    return `import { calendar } from ${formats};\n` + text.replace('at.toLocaleString("en-US", ', 'calendar(at, ');
  if (path.endsWith('/text.ts'))
    return (
      `import { decimal } from ${formats};\n` + text.replaceAll('value.toLocaleString(LOCALE, ', 'decimal(value, ')
    );
  return text;
}

// Exact cannot prove that a computed property is a data key. Lower dynamic
// reads in our own bridge to array operations or own data properties. Never
// follow prototypes or execute accessors. The fork and generated bundle are
// still subject to the SDK's normal admission checks.
function recordFields(js: string) {
  const { program, errors } = parseSync('renderer.mjs', js);
  if (errors.length) throw new Error(JSON.stringify(errors));
  type Span = { start: number; end: number };
  const edits: (Span & { value: string })[] = [];
  // Visit innermost operations first. Consume their edits when replacing
  // a containing expression, e.g. the second lookup in values[s][i].
  function code(n: Span) {
    let source = js.slice(n.start, n.end);
    while (edits.length && edits.at(-1)!.start >= n.start) {
      const edit = edits.pop()!;
      if (edit.end > n.end) throw new Error('Overlapping expression in renderer bundle');
      source = source.slice(0, edit.start - n.start) + edit.value + source.slice(edit.end - n.start);
    }
    return source;
  }
  const replace = (n: Span, value: string) => edits.push({ start: n.start, end: n.end, value });
  const writing = new Set<number>();
  new Visitor({
    ImportDeclaration(n) {
      // Bun retains an unused import for the authoring-only functions
      // from library.ts. They have no counterpart in the native entry.
      if (
        n.specifiers.length &&
        n.specifiers.every((s) => ['createLibrary', 'generateSystemPrompt'].includes(s.local.name))
      )
        replace(n, '');
    },
    AssignmentExpression(n) {
      const lhs = n.left;
      if (lhs.type === 'MemberExpression') writing.add(lhs.end);
    },
    'AssignmentExpression:exit'(n) {
      const lhs = n.left;
      if (lhs.type === 'ArrayPattern' && js.slice(lhs.start, lhs.end).includes('out[')) {
        if (js.slice(n.start, n.end) !== '[out[i], out[j]] = [out[j], out[i]]')
          throw new Error('Unexpected computed swap');
        code(n);
        replace(n, 'swapItems(out,i,j)');
        return;
      }
      if (lhs.type !== 'MemberExpression' || !lhs.computed || lhs.property.type === 'Literal') return;
      const right = code(n.right);
      const key = code(lhs.property);
      const obj = code(lhs.object);
      replace(n, `putField(${obj}, ${key}, ${right}, "${n.operator}")`);
    },
    UpdateExpression(n) {
      if (n.argument.type === 'MemberExpression') writing.add(n.argument.end);
    },
    'UpdateExpression:exit'(n) {
      const m = n.argument;
      if (m.type !== 'MemberExpression' || !m.computed || m.property.type === 'Literal') return;
      if (n.operator !== '++' || n.prefix) throw new Error('Unexpected field update');
      const key = code(m.property);
      replace(n, `putField(${code(m.object)},${key},1,"+=")`);
    },
    'Property:exit'(n) {
      if (n.computed) {
        const value = code(n.value);
        replace(n, `...Object.fromEntries([[${code(n.key)},${value}]])`);
      }
    },
    'MemberExpression:exit'(n) {
      if (!n.computed || n.property.type === 'Literal' || writing.has(n.end)) return;
      const key = code(n.property);
      replace(n, `readField(${code(n.object)}, ${key})`);
    },
  }).visit(program);
  return (
    `function readField(obj,key) {
    if (obj == null) return undefined;
    if (typeof key === "number" && (typeof obj === "string" || Array.isArray(obj) || ArrayBuffer.isView(obj))) {
      return Number.isInteger(key) && key >= 0 ? obj.at(key) : undefined;
    }
    return Object.getOwnPropertyDescriptor(obj,key)?.value;
  }
  function putField(obj,key,value,op) {
    if (op !== "=") {
      const old = readField(obj,key);
      if(op === "+=") value = old + value;
      else if(op === "|=") value = old | value;
      else if(op === "^=") value = old ^ value;
      else throw new Error("Unsupported assignment");
    }
    if (ArrayBuffer.isView(obj)) obj.set([value],key);
    else Object.defineProperty(obj,key,{value,writable:true,enumerable:true,configurable:true});
    return value;
  }
  function swapItems(out,i,j) {
    const temp=out.at(i);
    putField(out,i,out.at(j),"=");
    putField(out,j,temp,"=");
  }
` + code({ start: 0, end: js.length })
  );
}

export async function bundle() {
  const result = await Bun.build({
    entrypoints: [resolve(PACKAGE, '../openui-exact-ibex/runtime.ts')],
    format: 'esm',
    target: 'browser',
    external: ['@openuidev/lang-core'],
    plugins: [
      {
        name: 'openui-ibex',
        setup(build) {
          build.onLoad({ filter: /bridge\/stream\.ts$/ }, () => ({
            contents: 'export function streamProgram(){ throw new Error("Use a Contract source for HTTP"); }',
            loader: 'ts',
          }));
          build.onLoad({ filter: /vendor\/intelligent-ui\/lib\/functions\/.*\.ts$/ }, async ({ path }) => ({
            contents: functionsOnly(path, await Bun.file(path).text()),
            loader: 'ts',
          }));
        },
      },
    ],
  });
  const js = await result.outputs[0]!.text();
  return recordFields(
    js
      .replaceAll('"@openuidev/lang-core"', '"@openuidev/lang-core/exact"')
      .replaceAll('Math.random()', '(crypto.getRandomValues(new Uint32Array(1))[0]/4294967296)'),
  );
}
