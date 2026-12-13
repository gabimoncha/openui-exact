import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { version } from '../packages/openui-exact/package.json';
import { parseRecording } from '../packages/openui-exact/src/wire/recording.ts';
import { DEMO, PACKAGE, ROOT, run } from './exact.ts';
import { preparePublicFiles } from './pages-public.ts';
import { ensureExact } from './pin-exact.ts';

const app = resolve(ROOT, 'target/pages-app');
const site = resolve(ROOT, 'dist/openui-exact');
const archive = `openui-exact-${version}.tgz`;
const exact = ensureExact();
mkdirSync(app, { recursive: true });
// During a docs-only deployment build the playground against the released tarball.
const downloads = process.argv[2] ? resolve(process.argv[2]) : undefined;
if (!downloads) run([process.execPath, 'pm', 'pack', '--destination', app, '--quiet'], { cwd: PACKAGE });

// Compile against the package visitors install, including its Contract exports.
const library = resolve(app, 'node_modules/openui-exact');
rmSync(library, { recursive: true, force: true });
mkdirSync(library, { recursive: true });
run(['tar', '-xzf', resolve(downloads ?? app, archive), '--strip-components=1', '-C', library]);
cpSync(resolve(DEMO, 'exact.mjs'), resolve(app, 'exact.mjs'));
writeFileSync(
  resolve(app, 'package.json'),
  JSON.stringify({ private: true, dependencies: { 'openui-exact': version } }),
);
cpSync(resolve(ROOT, 'docs/playground'), app, { recursive: true });
const recordings: Record<string, { prompt: string; chunks: string[] }> = {};
for (const name of ['Airport', 'Race', 'Orbit', 'Festival']) {
  const id = name.toLowerCase();
  const file = Bun.file(resolve(ROOT, 'fixtures/streams', `${id}.jsonl`));
  const { recording, issues } = parseRecording(await file.text(), id);
  if (!recording?.chunks.length || typeof recording.header.prompt !== 'string')
    throw new Error(`Invalid example ${id}: ${JSON.stringify(issues)}`);
  recordings[name] = { prompt: recording.header.prompt, chunks: recording.chunks.map((chunk) => chunk.text) };
}
writeFileSync(
  resolve(app, 'recordings.ts'),
  `export default ${JSON.stringify(recordings)} as Record<string, {prompt: string, chunks: string[]}>;`,
);
// Exact normally retains hashed files from previous builds for open tabs.
rmSync(resolve(app, 'dist'), { recursive: true, force: true });
run([process.execPath, 'exact.mjs', 'web-build', '--out', 'dist'], { cwd: app, env: { EXACT: exact } });
rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
if (downloads) {
  for (const file of new Bun.Glob('openui-exact-*.tgz').scanSync(downloads)) {
    if (!/^openui-exact-\d+\.\d+\.\d+\.tgz$/.test(file)) continue;
    cpSync(resolve(downloads, file), resolve(site, file));
  }
} else cpSync(resolve(app, archive), resolve(site, archive));
cpSync(resolve(app, 'dist'), resolve(site, 'playground'), {
  recursive: true,
  filter: (path) => !path.endsWith('/.exact-build.json') && !path.endsWith('/.exact-web-output'),
});
writeFileSync(resolve(site, '.nojekyll'), '');
cpSync(resolve(ROOT, 'docs/site'), site, { recursive: true });

const reader = resolve(ROOT, 'docs/reader');
run([process.execPath, 'install', '--frozen-lockfile'], { cwd: reader });
run([process.execPath, resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', reader]);
run([process.execPath, 'build.tsx'], { cwd: reader, env: { NODE_ENV: 'production' } });
if (!readFileSync(resolve(site, 'exact.html'), 'utf8').includes(archive)) {
  throw new Error('Update the guide to install ' + archive);
}
const template = readFileSync(resolve(site, 'index.html'), 'utf8');
writeFileSync(
  resolve(site, 'index.html'),
  template.replaceAll('PACKAGE_FILE', archive).replaceAll('PACKAGE_VERSION', version),
);
preparePublicFiles(site);
