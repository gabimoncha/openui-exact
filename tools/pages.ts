import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { mood, pairs } from '../apps/server/booking.ts';
import { films, program } from '../apps/server/movie-program.ts';
import { version } from '../packages/openui-exact/package.json';
import { parseRecording } from '../packages/openui-exact/src/wire/recording.ts';
import { DEMO, PACKAGE, ROOT, run } from './exact.ts';
import { preparePublicFiles } from './pages-public.ts';
import { ensureExact } from './pin-exact.ts';

const staging = resolve(ROOT, 'target/pages-app');
const site = resolve(ROOT, 'dist/openui-exact');
const archive = `openui-exact-${version}.tgz`;
const exact = ensureExact();
mkdirSync(staging, { recursive: true });
// During a docs-only deployment build the playground against the released tarball.
const downloads = process.argv[2] ? resolve(process.argv[2]) : undefined;
if (!downloads) run([process.execPath, 'pm', 'pack', '--destination', staging, '--quiet'], { cwd: PACKAGE });

// Both examples compile against the same archive the visitor installs.
function stage(name: string, source: string) {
  const app = resolve(staging, name);
  rmSync(app, { recursive: true, force: true });
  const library = resolve(app, 'node_modules/openui-exact');
  mkdirSync(library, { recursive: true });
  run(['tar', '-xzf', resolve(downloads ?? staging, archive), '--strip-components=1', '-C', library]);
  cpSync(resolve(DEMO, 'exact.mjs'), resolve(app, 'exact.mjs'));
  writeFileSync(
    resolve(app, 'package.json'),
    JSON.stringify({ private: true, dependencies: { 'openui-exact': version } }),
  );
  cpSync(resolve(ROOT, source), app, { recursive: true });
  return app;
}

function build(app: string) {
  run([process.execPath, 'exact.mjs', 'web-build', '--out', 'dist'], { cwd: app, env: { EXACT: exact } });
}

const playground = stage('playground', 'docs/playground');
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
  resolve(playground, 'recordings.ts'),
  `export default ${JSON.stringify(recordings)} as Record<string, {prompt: string, chunks: string[]}>;`,
);
build(playground);

const movie = stage('movie-night', 'apps/movie-night/preview');
// The manifest shares the TV's design. Contract imports must stay inside the app root.
cpSync(resolve(ROOT, 'apps/movie-night/screen/app.forma'), resolve(staging, 'screen/app.forma'));
for (const file of ['screen/poster.contract', 'screen/picker.contract', 'phone/ticket.contract']) {
  cpSync(resolve(ROOT, 'apps/movie-night', file), resolve(movie, basename(file)));
}
const shows = mood.options.map((choice) => {
  const { title, screen, time, price } = films[choice];
  const date = 'Tomorrow';
  return { mood: choice, title, date, screen, time, total: `$${price * 2}`, chunks: program(choice, date, []) };
});
writeFileSync(resolve(movie, 'shows.ts'), `export default ${JSON.stringify({ shows, pairs })};\n`);
build(movie);

rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
if (downloads) {
  for (const file of new Bun.Glob('openui-exact-*.tgz').scanSync(downloads)) {
    if (!/^openui-exact-\d+\.\d+\.\d+\.tgz$/.test(file)) continue;
    cpSync(resolve(downloads, file), resolve(site, file));
  }
} else cpSync(resolve(staging, archive), resolve(site, archive));
for (const app of [playground, movie]) {
  cpSync(resolve(app, 'dist'), resolve(site, basename(app)), {
    recursive: true,
    filter: (path) => !path.endsWith('/.exact-build.json') && !path.endsWith('/.exact-web-output'),
  });
}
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
