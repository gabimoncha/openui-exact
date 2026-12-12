import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { version } from '../packages/openui-exact/package.json';
import { parseRecording } from '../packages/openui-exact/src/wire/recording.ts';
import { DEMO, PACKAGE, ROOT, run } from './exact.ts';
import { ensureExact } from './pin-exact.ts';

const app = resolve(ROOT, 'target/pages-app');
const site = resolve(ROOT, 'dist/openui-exact');
const archive = `openui-exact-${version}.tgz`;
const exact = ensureExact();
mkdirSync(app, { recursive: true });
run([process.execPath, 'pm', 'pack', '--destination', app, '--quiet'], { cwd: PACKAGE });

// Compile against the package visitors install, including its Contract exports.
const library = resolve(app, 'node_modules/openui-exact');
rmSync(library, { recursive: true, force: true });
mkdirSync(library, { recursive: true });
run(['tar', '-xzf', resolve(app, archive), '--strip-components=1', '-C', library]);
cpSync(resolve(DEMO, 'exact.mjs'), resolve(app, 'exact.mjs'));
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
run([process.execPath, 'exact.mjs', 'web-build', '--out', 'dist'], { cwd: app, env: { EXACT: exact } });
rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
cpSync(resolve(app, archive), resolve(site, archive));
cpSync(resolve(app, 'dist'), resolve(site, 'playground'), {
  recursive: true,
  filter: (path) => !path.endsWith('/.exact-build.json') && !path.endsWith('/.exact-web-output'),
});
writeFileSync(resolve(site, '.nojekyll'), '');
cpSync(resolve(ROOT, 'docs/site'), site, { recursive: true });

const repo = 'https://github.com/gabimoncha/openui-exact';
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8');
const template = read('docs/site/index.html');
const readme = read('README.md');
const wiring = readme.match(/### Connect your app\n([\s\S]+?)\n### /)?.[1];
if (!wiring) throw new Error('Missing README integration example');
for (const [page, title] of Object.entries({
  exact: 'Integration',
  components: 'Components',
  prompting: 'Prompting',
})) {
  let markdown = read(`docs/${page}.md`);
  if (page === 'exact')
    markdown = markdown.replace('## Actions and forms', () => `## Connect your app\n${wiring}\n## Actions and forms`);
  if (page === 'components') {
    // The catalog demonstrates Markdown link syntax with a placeholder URL.
    markdown = markdown.replaceAll('[links](https://…)', '`[links](https://…)`');
    const fixtures = markdown.indexOf('## `fixtures`');
    const standard = markdown.indexOf('## `default`');
    markdown = markdown.slice(0, fixtures) + markdown.slice(standard) + '\n' + markdown.slice(fixtures, standard);
  }
  const content = Bun.markdown
    .html(markdown, { headings: { ids: true } })
    .replaceAll('href="https://gabimoncha.github.io/openui-exact/"', 'href="./"')
    .replaceAll('href="../README.md#use-it-in-your-own-exact-app"', 'href="#connect-your-app"')
    .replaceAll('href="playground/app.ts"', `href="${repo}/blob/main/docs/playground/app.ts"`)
    .replaceAll('href="../', `href="${repo}/blob/main/`)
    .replace(/href="(components|prompting)\.md"/g, 'href="$1.html"');
  const toc = Array.from(
    content.matchAll(/<h[23] id="([^"]+)">(.+?)<\/h[23]>/g),
    ([, id, label]) => `<a href="#${id}">${label}</a>`,
  ).join('');
  const html = template
    .replace('<title>', `<title>${title} · `)
    .replace('aria-current="page"', '')
    .replace(`href="${page}.html"`, `href="${page}.html" aria-current="page"`)
    .replace(
      /<main[\s\S]*<\/main>/,
      () =>
        `<main class="guide"><aside><nav aria-label="On this page">${toc}</nav></aside><article>${content}</article></main>`,
    );
  writeFileSync(resolve(site, `${page}.html`), html);
}
writeFileSync(resolve(site, 'index.html'), template.replaceAll('PACKAGE_FILE', archive));
