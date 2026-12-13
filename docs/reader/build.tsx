import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initSimpleSearch, type Index } from 'fumadocs-core/search/server';
import { renderToString } from 'react-dom/server';
import { guides, Reader, repo } from './reader.tsx';

const outdir = resolve(import.meta.dir, '../../dist/openui-exact');
const write = (file: string, value: string) => Bun.write(resolve(outdir, file), value);
const indexes: Index[] = [];
const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

for (const { id, url, name } of guides) {
  const markdown = await Bun.file(resolve(import.meta.dir, '../' + id + '.md')).text();
  const content = Bun.markdown
    .html(markdown, { headings: { ids: true } })
    .replaceAll('href="https://gabimoncha.github.io/openui-exact/"', 'href="./"')
    .replaceAll('href="../README.md#', `href="${repo}#`)
    .replaceAll('href="playground/app.ts"', `href="${repo}/blob/main/docs/playground/app.ts"`)
    .replaceAll('href="../', `href="${repo}/blob/main/`)
    .replace(/href="(components|prompting|exact)\.md(?=["#])/g, 'href="$1.html');
  const heading = /<h1 id="([^"]+)">(.+?)<\/h1>/.exec(content);
  if (!heading?.[1] || !heading[2]) throw new Error('Missing title in ' + id);
  const title = plain(heading[2]);
  let html = content
    .slice(heading.index + heading[0].length)
    .trim()
    .replaceAll('<pre>', '<pre><button type="button" aria-live="polite">Copy</button>');
  // Link a search result to its signature, including names shared by both libraries.
  if (id === 'components') {
    const fixtures = html.indexOf('<h2 id="fixtures-');
    html = html.replace(/<tr><td><code>(\w+)\(.*?<\/tr>/g, (row, component, offset) => {
      const library = offset >= fixtures ? 'fixtures' : 'default';
      const anchor = library + '-' + component;
      indexes.push({ title: component, breadcrumbs: [name, library], content: plain(row), url: url + '#' + anchor });
      return row.replace('<tr>', `<tr id="${anchor}">`);
    });
  }
  const headings = [...html.matchAll(/<h([23]) id="([^"]+)">(.+?)<\/h[23]>/g)];
  const toc = headings.map((match, i) => {
    if (!match[2] || !match[3]) throw new Error('Missing section title or anchor in ' + id);
    const section = { title: plain(match[3]), url: '#' + match[2], depth: Number(match[1]) };
    const body = html.slice(match.index + match[0].length, headings[i + 1]?.index);
    indexes.push({ title: section.title, breadcrumbs: [name], content: plain(body), url: url + section.url });
    return section;
  });
  const page = { url, title, anchor: heading[1], toc };
  const rendered = renderToString(<Reader {...page} html={html} />);
  await write(
    id + '.html',
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${Bun.escapeHTML(title)} · openui-exact</title>
<link rel="icon" href="mark.svg"><link rel="stylesheet" href="reader.css"></head>
<body><div id="docs">${rendered}</div>
<script id="page" type="application/json">${JSON.stringify(page).replaceAll('<', '\\u003c')}</script>
<script type="module" src="client.js"></script></body></html>`,
  );
}

const search = initSimpleSearch({ indexes });
await write('search.json', JSON.stringify(await search.export()));
const css = await Bun.file(fileURLToPath(import.meta.resolve('fumadocs-ui/style.css'))).text();
await write('reader.css', css + '\n' + (await Bun.file(resolve(import.meta.dir, 'reader.css')).text()));
await Bun.build({
  entrypoints: [resolve(import.meta.dir, 'client.tsx')],
  outdir,
  minify: true,
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"' },
});
