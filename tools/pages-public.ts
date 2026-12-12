import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { relative, resolve } from 'node:path';

// Exact can put the build machine's absolute source paths in bundler region labels.
export function preparePublicFiles(site: string): void {
  const home = homedir();
  const paths = [home, home.replaceAll('\\', '/'), home.replaceAll('\\', '\\\\')].filter((p) => p.length > 3);
  for (const entry of readdirSync(site, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = resolve(entry.parentPath, entry.name);
    let bytes = readFileSync(file);
    if (/\.[cm]?js$/.test(file)) {
      const source = bytes.toString();
      const clean = source.replace(/^([ \t]*\/\/#region)[ \t]+[^\r\n]*$/gm, '$1');
      if (clean !== source) {
        writeFileSync(file, clean);
        bytes = Buffer.from(clean);
      }
    }
    if (paths.some((path) => bytes.includes(path))) throw new Error(`Local home path in ${relative(site, file)}`);
  }
}
