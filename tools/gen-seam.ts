// Writes packages/openui-exact/src/schema.ts, the TypeScript twin of the seam
// Contract declares in packages/openui-exact/shapes.contract.
//
//   bun tools/gen-seam.ts           write the file
//   bun tools/gen-seam.ts --check   exit 1 when the file is out of date
//
// Exact's `contract types` writes types only for an app's sources, so the
// package generates its own: each named enum (also one shapes.contract `use`s
// from another file) becomes a `const` list of its members and the union of
// them, and each shape a type with the same fields in the same order. A `//`
// comment right above a declaration or a field becomes its doc comment.
import { dirname, resolve } from 'node:path';
import { PACKAGE } from './exact.ts';
import { emit, finish, formatted, header } from './gen-util.ts';

const SOURCE = resolve(PACKAGE, 'shapes.contract');
const OUT = resolve(PACKAGE, 'src/schema.ts');

export type ContractEnum = { kind: 'enum'; name: string; doc: string[]; members: string[]; file: string };
export type ContractField = { name: string; type: string; doc: string[] };
export type ContractShape = { kind: 'shape'; name: string; doc: string[]; fields: ContractField[] };
export type ContractDecl = ContractEnum | ContractShape;
export type ContractFile = { uses: { names: string[]; from: string }[]; decls: ContractDecl[] };

/** Reads the `use`, `enum` and `shape` declarations of a Contract file; skips everything else. */
export function parseContract(source: string, file: string): ContractFile {
  const out: ContractFile = { uses: [], decls: [] };
  let doc: string[] = [];
  let current: ContractDecl | null = null;
  for (const raw of source.split('\n')) {
    const line = raw.trimEnd();
    const indented = /^\s/.test(line);
    const text = line.trim();
    if (text === '') {
      if (!indented) doc = [];
      continue;
    }
    if (text.startsWith('//')) {
      doc.push(text.replace(/^\/\/ ?/, ''));
      continue;
    }
    if (!indented) {
      current = null;
      const use = /^use (.+) from "(.+)"$/.exec(text);
      const decl = /^(enum|shape) (\w+)$/.exec(text);
      if (use) out.uses.push({ names: use[1]!.split(',').map((n) => n.trim()), from: use[2]! });
      else if (decl?.[1] === 'enum') current = { kind: 'enum', name: decl[2]!, doc, members: [], file };
      else if (decl?.[1] === 'shape') current = { kind: 'shape', name: decl[2]!, doc, fields: [] };
      if (current) out.decls.push(current);
      doc = [];
      continue;
    }
    if (current?.kind === 'enum') {
      const member = /^"((?:[^"\\]|\\.)*)"$/.exec(text);
      if (!member) throw new Error(`${file}: enum ${current.name}: expected a quoted member, got ${text}`);
      current.members.push(JSON.parse(`"${member[1]}"`) as string);
    } else if (current?.kind === 'shape') {
      const field = /^(\w+): (.+)$/.exec(text);
      if (!field) throw new Error(`${file}: shape ${current.name}: expected a field, got ${text}`);
      current.fields.push({ name: field[1]!, type: field[2]!, doc });
    }
    doc = [];
  }
  return out;
}

/** The enums a file declares, plus those it imports by name, followed through `use`. */
export async function enumsOf(file: string, wanted?: string[]): Promise<ContractEnum[]> {
  const parsed = parseContract(await Bun.file(file).text(), file);
  const own = parsed.decls.filter((d): d is ContractEnum => d.kind === 'enum');
  const found: ContractEnum[] = [];
  for (const use of parsed.uses) {
    if (!use.from.startsWith('.')) continue;
    found.push(...(await enumsOf(resolve(dirname(file), use.from), use.names)));
  }
  found.push(...own);
  return wanted ? found.filter((e) => wanted.includes(e.name)) : found;
}

/** The TypeScript type of a Contract field type. */
export function tsType(type: string, enums: Set<string>, shapes: Set<string>): string {
  const list = /^(.+)\[\]$/.exec(type);
  if (list) {
    const item = tsType(list[1]!, enums, shapes);
    return item.includes('|') ? `(${item})[]` : `${item}[]`;
  }
  const option = /^option<(.+)>$/.exec(type);
  if (option) return `${tsType(option[1]!, enums, shapes)} | null`;
  const inline = /^enum<(.+)>$/.exec(type);
  if (inline)
    return inline[1]!
      .split(',')
      .map((m) => m.trim())
      .join(' | ');
  if (type === 'string' || type === 'number') return type;
  if (type === 'bool') return 'boolean';
  if (enums.has(type) || shapes.has(type)) return type;
  throw new Error(`shapes.contract: unknown type ${type}`);
}

const jsdoc = (doc: string[], indent = '') =>
  doc.length === 0 ? '' : `${indent}/** ${doc.join(`\n${indent} * `)} */\n`;

export async function generate(): Promise<string> {
  const source = await Bun.file(SOURCE).text();
  const parsed = parseContract(source, SOURCE);
  const enums = await enumsOf(SOURCE);
  const shapes = parsed.decls.filter((d): d is ContractShape => d.kind === 'shape');
  const enumNames = new Set(enums.map((e) => e.name));
  const shapeNames = new Set(shapes.map((s) => s.name));
  const parts = [
    `${header('gen-seam.ts', 'packages/openui-exact/shapes.contract')}\n//\n// The snapshot the bridge hands to Contract. Exact refuses an answer with a\n// field its shape lacks, so each type carries exactly its shape's fields.\n`,
  ];
  for (const e of enums) {
    const values = `${e.name}Values`;
    parts.push(
      `${jsdoc(e.doc)}export const ${values} = ${JSON.stringify(e.members)} as const;\nexport type ${e.name} = (typeof ${values})[number];\n`,
    );
  }
  for (const shape of shapes) {
    const fields = shape.fields
      .map((f) => `${jsdoc(f.doc, '  ')}  ${f.name}: ${tsType(f.type, enumNames, shapeNames)};`)
      .join('\n');
    parts.push(`${jsdoc(shape.doc)}export type ${shape.name} = {\n${fields}\n};\n`);
  }
  return formatted(parts.join('\n'), OUT);
}

if (import.meta.main) {
  const outputs = new Map([[OUT, await generate()]]);
  finish('gen-seam', outputs, await emit(outputs));
}
