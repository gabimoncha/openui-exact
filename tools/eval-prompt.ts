// Offline prompt evaluation: checks every shipped prompt variant against
// component coverage, character budgets, balanced code fences, cut-component
// regressions, and the recorded streams in fixtures/streams/*.jsonl.
//
//   bun run eval:prompt
import { Glob } from 'bun';
import { resolve } from 'node:path';
import { libraries, type LibraryName } from '../packages/openui-exact/src/library/libraries.ts';
import { generatePrompt } from '../packages/openui-exact/src/library/library.ts';
import { ROOT } from './exact.ts';
import { lintFile } from './oui-lint.ts';

type Variant = {
  label: string;
  library: LibraryName;
  editMode: boolean;
  /** Baseline char length + ~15% headroom so prompt bloat is caught early. */
  maxChars: number;
};

// Baselines measured at 22,218 / 23,356 / 4,778 / 5,916 chars (~15% headroom).
const VARIANTS: readonly Variant[] = [
  { label: 'default', library: 'default', editMode: false, maxChars: 25_600 },
  { label: 'default --edit', library: 'default', editMode: true, maxChars: 26_900 },
  { label: 'fixtures', library: 'fixtures', editMode: false, maxChars: 5_500 },
  { label: 'fixtures --edit', library: 'fixtures', editMode: true, maxChars: 6_850 },
];

// Upstream Intelligent UI components intentionally excluded from this package
// (see packages/openui-exact/vendor/intelligent-ui/UPSTREAM).
const CUT_COMPONENTS = ['YouTube', 'HtmlView', 'Math', 'Flashcard', 'Celebration'] as const;

const MIN_RECORDINGS = 9;

function checkVariant(variant: Variant): { length: number; failures: string[] } {
  const failures: string[] = [];
  const library = libraries[variant.library];
  const prompt = generatePrompt(library, variant.editMode ? { editMode: true } : {});

  if (prompt.length === 0) {
    failures.push(`${variant.label}: generated prompt is empty`);
    return { length: 0, failures };
  }

  if (prompt.length > variant.maxChars) {
    failures.push(`${variant.label}: ${prompt.length} chars exceeds budget ${variant.maxChars}`);
  }

  for (const name of Object.keys(library.spec.components)) {
    if (!new RegExp(`\\b${name}\\s*\\(`).test(prompt)) {
      failures.push(`${variant.label}: component ${name} is missing from prompt`);
    }
  }

  const fenceCount = prompt.split('\n').filter((line) => /^\s*```/.test(line)).length;
  if (fenceCount === 0 || fenceCount % 2 !== 0) {
    failures.push(`${variant.label}: unbalanced fenced code blocks (${fenceCount} fence lines)`);
  }

  for (const cut of CUT_COMPONENTS) {
    if (new RegExp(`\\b${cut}\\b`).test(prompt)) {
      failures.push(`${variant.label}: references cut component ${cut}`);
    }
  }

  return { length: prompt.length, failures };
}

async function checkRecordings(): Promise<{ count: number; failures: string[] }> {
  const failures: string[] = [];
  const found: string[] = [];
  for await (const file of new Glob('fixtures/streams/*.jsonl').scan({ cwd: ROOT, onlyFiles: true })) {
    found.push(resolve(ROOT, file));
  }
  found.sort();

  if (found.length < MIN_RECORDINGS) {
    failures.push(`recordings: expected at least ${MIN_RECORDINGS} files in fixtures/streams/, found ${found.length}`);
  }

  for (const file of found) {
    const problems = await lintFile(file);
    for (const p of problems) {
      if (p.severity === 'error' || p.id === 'openui-unresolved') {
        failures.push(`${p.file}:${p.line}:${p.col} [${p.id}] ${p.message}`);
      }
    }
  }

  return { count: found.length, failures };
}

const failures: string[] = [];
const lengths = new Map<string, number>();

for (const variant of VARIANTS) {
  const res = checkVariant(variant);
  lengths.set(variant.label, res.length);
  failures.push(...res.failures);
}

for (const lib of ['default', 'fixtures'] as const) {
  const base = lengths.get(lib) ?? 0;
  const edit = lengths.get(`${lib} --edit`) ?? 0;
  if (edit <= base) {
    failures.push(`${lib} --edit: expected edit prompt (${edit} chars) to extend base prompt (${base} chars)`);
  }
}

const recordings = await checkRecordings();
failures.push(...recordings.failures);

if (failures.length) {
  for (const line of failures) console.error(line);
  process.exit(1);
}

console.log(`${VARIANTS.length} prompts, ${recordings.count} recordings`);
