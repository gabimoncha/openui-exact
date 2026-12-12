// Writes what each component library's LibrarySpec decides, so Contract,
// TypeScript, the prompt and the docs follow the spec instead of a hand copy.
//
//   bun tools/gen-library.ts           write the files
//   bun tools/gen-library.ts --check   exit 1 when a file is out of date
//
// For each library in src/library/libraries.ts (the spec is the fixtures
// library's vendored library.json, and what `buildDefaultLibrary()` makes from
// the default library's zod schemas):
//   components/generated/<library>.contract   a named enum per string-enum prop
//   src/library/generated/<library>.ts        the same enums, and `<Library>Props`,
//                                             each component's props, for its adapter
//   src/library/generated/<library>.spec.json the LibrarySpec
//   src/library/generated/<library>.prompt.txt lang-core's system prompt
// and, across libraries:
//   components/generated/views.contract       `enum ViewType`: `Container`, `Unknown`
//                                             and `<Library><Type>` for each leaf
//   docs/components.md                        each library's components
//
// Enum names start with the library's name (`FixturesTextVariant`), since two
// libraries can share a component name. Exact's `contract rust` turns each
// member into a Rust variant; two members that would become one are refused
// here, as the compiler would refuse them.
// It imports each library's source only, never a module that reads a file it
// writes, so it runs with every generated file deleted.
import { resolve } from 'node:path';
import fixturesSpec from '../fixtures/spec/1.0/library.json';
import { buildDefaultSpec, FIXTURES_CONTAINERS } from '../packages/openui-exact/src/library/default-spec.ts';
import { defineLibrary, generatePrompt } from '../packages/openui-exact/src/library/library.ts';
import type { OpenUILibrary, OpenUISpec } from '../packages/openui-exact/src/library/types.ts';
import { PACKAGE, ROOT } from './exact.ts';
import { emit, finish, formatAll, header } from './gen-util.ts';

type Json = Record<string, unknown>;

const rawFixturesSpec = fixturesSpec as unknown as OpenUISpec;
const fixturesSource = defineLibrary(
  rawFixturesSpec,
  Object.fromEntries(
    Object.keys(rawFixturesSpec.components).map((name) => [
      name,
      FIXTURES_CONTAINERS.has(name) ? { container: true, adapt: () => ({}) } : { adapt: () => ({}) },
    ]),
  ),
  { Upper: ({ text: value }) => (typeof value === 'string' ? value.toUpperCase() : null) },
  { views: 'Fixtures' },
);

/** The libraries of src/library/libraries.ts, each made from its source. */
const libraries: Record<string, OpenUILibrary> = { fixtures: fixturesSource, default: buildDefaultSpec() };

const CONTRACTS = resolve(PACKAGE, 'components/generated');
const TS = resolve(PACKAGE, 'src/library/generated');
const DOCS = resolve(ROOT, 'docs/components.md');

/** The library's spec source, named in each generated file's header. */
const SOURCES: Record<string, string> = {
  fixtures: 'fixtures/spec/1.0/library.json',
  default: 'packages/openui-exact/src/library/default-source.ts',
};

const pascal = (word: string) =>
  word
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');

/** The Rust variant name Exact's `contract rust` gives an enum member (contract/cli/src/rust.rs `variant_name`). */
export function rustVariant(member: string): string {
  let out = member
    .split(/[^A-Za-z0-9]/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');
  if (out === '' || out === '_') return '_Empty_';
  if (/^\d/.test(out)) out = `_${out}`;
  return out;
}

function checkVariants(name: string, members: string[]): void {
  const seen = new Map<string, string>();
  for (const member of members) {
    const variant = rustVariant(member);
    const previous = seen.get(variant);
    if (previous !== undefined)
      throw new Error(
        `enum ${name}: members ${JSON.stringify(previous)} and ${JSON.stringify(member)} both become Rust ${variant}`,
      );
    seen.set(variant, member);
  }
}

type NamedEnum = { name: string; members: string[]; doc: string };

/** Turns a library's JSON Schema into TypeScript types, collecting its string enums as it goes. */
class Typer {
  readonly enums: NamedEnum[] = [];
  readonly aliases = new Map<string, string>();
  constructor(
    readonly prefix: string,
    readonly defs: Record<string, Json>,
    readonly components: Set<string>,
  ) {}

  private enumName(name: string, members: string[], doc: string): string {
    const existing = this.enums.find((e) => e.name === name);
    if (existing) {
      if (JSON.stringify(existing.members) !== JSON.stringify(members))
        throw new Error(`two enums named ${name} with different members`);
      return name;
    }
    checkVariants(name, members);
    this.enums.push({ name, members, doc });
    return name;
  }

  /** The TypeScript type of a schema; `path` names an enum found inside it. */
  type(schema: Json | undefined, path: string, doc: string): string {
    if (!schema || Object.keys(schema).length === 0) return 'unknown';
    if (typeof schema.$ref === 'string') {
      const target = schema.$ref.replace('#/$defs/', '');
      if (this.components.has(target)) return 'ElementNode';
      return this.alias(target);
    }
    for (const key of ['anyOf', 'oneOf'] as const) {
      const options = schema[key] as Json[] | undefined;
      if (options) {
        const enumBranches = options.filter((o) => Array.isArray(o.enum)).length;
        let n = 0;
        return union(
          options.map((o) => this.type(o, Array.isArray(o.enum) && enumBranches > 1 ? `${path}${++n}` : path, doc)),
        );
      }
    }
    if (Array.isArray(schema.enum)) {
      const members = schema.enum as unknown[];
      if (members.every((m) => typeof m === 'string') && path)
        return this.enumName(`${this.prefix}${path}`, members as string[], doc);
      return union(members.map((m) => JSON.stringify(m)));
    }
    if ('const' in schema) return JSON.stringify(schema.const);
    const type = schema.type;
    if (Array.isArray(type)) return union(type.map((t) => this.type({ ...schema, type: t }, path, doc)));
    switch (type) {
      case 'string':
        return 'string';
      case 'number':
      case 'integer':
        return 'number';
      case 'boolean':
        return 'boolean';
      case 'null':
        return 'null';
      case 'array': {
        const item = this.type(schema.items as Json | undefined, path, doc);
        return /[|&]/.test(item) ? `(${item})[]` : `${item}[]`;
      }
      case 'object':
        return this.object(schema, path, doc);
    }
    return 'unknown';
  }

  object(schema: Json, path: string, doc: string): string {
    const properties = schema.properties as Record<string, Json> | undefined;
    if (!properties) {
      const extra = schema.additionalProperties;
      if (extra && typeof extra === 'object') return `Record<string, ${this.type(extra as Json, path, doc)}>`;
      return 'Record<string, unknown>';
    }
    const required = new Set((schema.required as string[] | undefined) ?? []);
    const fields = Object.entries(properties).map(([key, prop]) => {
      const description = typeof prop.description === 'string' ? `/** ${prop.description} */ ` : '';
      return `${description}${JSON.stringify(key)}${required.has(key) ? '' : '?'}: ${this.type(prop, `${path}${pascal(key)}`, `${doc}.${key}`)};`;
    });
    return `{ ${fields.join(' ')} }`;
  }

  /** A shared `$defs` entry that is not a component, as a named type. */
  alias(def: string): string {
    const name = `${this.prefix}${pascal(def)}`;
    if (!this.aliases.has(def)) {
      this.aliases.set(def, '');
      // An enum inside a shared type is named `<Def>Token`, so it never takes the type's own name.
      this.aliases.set(def, this.type(this.defs[def], `${pascal(def)}Token`, def));
    }
    return name;
  }
}

function union(types: string[]): string {
  const unique = [...new Set(types)];
  return unique.includes('unknown') ? 'unknown' : unique.join(' | ');
}

const contractEnum = (e: NamedEnum) =>
  `// ${e.doc}\nenum ${e.name}\n${e.members.map((m) => `  ${JSON.stringify(m)}`).join('\n')}\n`;

function libraryOutputs(name: string, library: OpenUILibrary, outputs: Map<string, string>): void {
  const { spec } = library;
  const prefix = pascal(name);
  const defs = (spec.schema.$defs ?? {}) as Record<string, Json>;
  const components = Object.keys(spec.components);
  const typer = new Typer(prefix, defs, new Set(components));
  const props = components.map((component) => {
    const schema = defs[component] ?? {};
    const type = typer.object(schema, component, component);
    const description = spec.components[component]?.description;
    return `${description ? `/** ${description} */\n` : ''}${component}: ${type};`;
  });
  const source = SOURCES[name] ?? `packages/openui-exact/src/library/libraries.ts (${name})`;

  const aliases = [...typer.aliases].map(
    ([def, type]) => `/** \`$defs.${def}\` */\nexport type ${prefix}${pascal(def)} = ${type};`,
  );
  const enums = typer.enums.map(
    (e) =>
      `/** ${e.doc} */\nexport const ${e.name}Values = ${JSON.stringify(e.members)} as const;\nexport type ${e.name} = (typeof ${e.name}Values)[number];`,
  );
  const ts = [
    header('gen-library.ts', source),
    `// The ${name} library's component props, as its spec's JSON Schema declares them.`,
    "import type { ElementNode } from '@openuidev/lang-core';",
    '',
    ...aliases,
    ...enums,
    `/** Each component's props, by component name: the type an adapter's \`props\` reads. */\nexport type ${prefix}Props = {\n${props.join('\n')}\n};`,
    `export type ${prefix}Component = keyof ${prefix}Props;`,
    `export const ${prefix}Components = ${JSON.stringify(components)} as const satisfies readonly ${prefix}Component[];`,
  ].join('\n\n');
  const tsPath = resolve(TS, `${name}.ts`);
  outputs.set(tsPath, ts);

  const specPath = resolve(TS, `${name}.spec.json`);
  outputs.set(specPath, JSON.stringify(spec));
  outputs.set(resolve(TS, `${name}.prompt.txt`), generatePrompt(library));
}

function viewsOutput(outputs: Map<string, string>): void {
  const leaves = new Set<string>();
  for (const [name, library] of Object.entries(libraries as Record<string, OpenUILibrary>)) {
    if (library.views !== pascal(name))
      throw new Error(`library ${name}: views is ${JSON.stringify(library.views)}; it must be "${pascal(name)}"`);
    for (const [component, adapter] of Object.entries(library.adapters))
      if (!adapter.container) leaves.add(`${library.views}${component}`);
  }
  const members = ['Unknown', 'Container', ...[...leaves].sort()];
  checkVariants('ViewType', members);
  outputs.set(
    resolve(CONTRACTS, 'views.contract'),
    [
      header('gen-library.ts', 'every library in packages/openui-exact/src/library/libraries.ts'),
      '',
      '// The view that draws a node: the generic container of a level, a leaf',
      "// component's own view, or the placeholder for a type with none. A leaf's",
      "// member is its library's `views` prefix plus its type (`FixturesText`),",
      '// drawn by `component <member>View`.',
      contractEnum({ name: 'ViewType', members, doc: 'UINode.view' }).replace('// UINode.view\n', ''),
    ].join('\n'),
  );
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function docsOutput(outputs: Map<string, string>): void {
  const sections = Object.entries(libraries)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, library]) => {
      const { spec } = library;
      const groups = spec.componentGroups?.length
        ? spec.componentGroups
        : [{ name: 'Components', components: Object.keys(spec.components) }];
      const grouped = new Set(groups.flatMap((g) => g.components));
      const rest = Object.keys(spec.components).filter((c) => !grouped.has(c));
      const all = rest.length ? [...groups, { name: 'Other', components: rest }] : groups;
      const tables = all.map((group) => {
        const rows = group.components
          .filter((c) => spec.components[c])
          .map((c) => {
            return `| \`${cell(spec.components[c]!.signature)}\` | ${cell(spec.components[c]!.description ?? '').replaceAll('[links](https://…)', '`[links](https://…)`')} |`;
          });
        return `### ${group.name}\n\n| Signature | Description |\n| --- | --- |\n${rows.join('\n')}`;
      });
      return `## \`${name}\` (root \`${spec.root}\`, ${Object.keys(spec.components).length} components)\n\nIn a repository clone, run \`bun run prompt ${name}\` to print the system prompt.\n\n${tables.join('\n\n')}`;
    });
  const text = `<!-- ${header('gen-library.ts', "each library's spec", '').trim()} -->\n\n# Components\n\nUse \`default\` in your app. The smaller \`fixtures\` library is for compatibility tests. Arguments follow the order shown. You can omit arguments followed by a question mark. The descriptions come from the system prompt the model reads. See [how to stream a reply](exact.md#stream-your-own-replies) with these components.\n\n${sections.join('\n\n')}\n`;
  outputs.set(DOCS, text);
}

export function generate(): Map<string, string> {
  const outputs = new Map<string, string>();
  for (const [name, library] of Object.entries(libraries as Record<string, OpenUILibrary>))
    libraryOutputs(name, library, outputs);
  viewsOutput(outputs);
  docsOutput(outputs);
  formatAll(outputs);
  return outputs;
}

if (import.meta.main) {
  const outputs = generate();
  finish('gen-library', outputs, await emit(outputs));
}
