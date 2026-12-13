// Checks every relative link and anchor in the repo's docs: README.md,
// AGENTS.md, the demo guides and docs/**/*.md. A link resolves when its
// file exists and its `#anchor`, if any, names a heading of that file as
// GitHub slugs it. Links with a scheme (https:, mailto:) are not fetched.
// Prints one `file:line: <link>: <why>` per broken link and exits 1 on any.
//
//   bun tools/check-links.ts
import { Glob } from 'bun';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { ROOT } from './exact.ts';

const files = [
  'README.md',
  'AGENTS.md',
  'apps/demo/AGENTS.md',
  'apps/movie-night/README.md',
  ...new Glob('docs/**/*.md').scanSync({ cwd: ROOT }),
];

/** GitHub's heading anchor: lower case, punctuation but `-` and `_` dropped, spaces as `-`. */
const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** Code blocks and inline code hold no links. */
const prose = (text: string) => text.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, ' '));

const anchors = new Map<string, Set<string>>();
function anchorsOf(file: string): Set<string> {
  let set = anchors.get(file);
  if (!set) {
    set = new Set();
    const seen = new Map<string, number>();
    for (const [, heading] of prose(readFileSync(file, 'utf8')).matchAll(/^#{1,6}\s+(.+)$/gm)) {
      const base = slug(heading!);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      set.add(n === 0 ? base : `${base}-${n}`);
    }
    anchors.set(file, set);
  }
  return set;
}

const broken: string[] = [];
for (const file of files) {
  const path = resolve(ROOT, file);
  if (!existsSync(path)) continue;
  const lines = prose(readFileSync(path, 'utf8')).split('\n');
  for (const [i, line] of lines.entries()) {
    for (const [, target] of line.replace(/`[^`]*`/g, '').matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target!)) continue;
      const [part, anchor] = target!.split('#') as [string, string | undefined];
      const dest = part === '' ? path : resolve(dirname(path), decodeURIComponent(part));
      const where = `${file}:${i + 1}: ${target}`;
      if (!existsSync(dest)) broken.push(`${where}: no such file`);
      else if (anchor !== undefined) {
        if (statSync(dest).isDirectory() || !dest.endsWith('.md'))
          broken.push(`${where}: an anchor into a non-Markdown file`);
        else if (!anchorsOf(dest).has(anchor))
          broken.push(`${where}: no heading #${anchor} in ${relative(ROOT, dest)}`);
      }
    }
  }
}
if (broken.length > 0) {
  console.error(broken.join('\n'));
  process.exit(1);
}
console.log(`${files.length} files, every relative link resolves`);
