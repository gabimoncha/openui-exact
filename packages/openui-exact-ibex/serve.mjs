// Local example for the generated app. Only serve files in the static build
// and the package's public map assets, never the project directory.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const assets = new Map();
for (const [prefix, dir] of [
  ['/', resolve('dist')],
  ['/openui-assets/', resolve(import.meta.dir, 'openui-assets')],
]) {
  if (existsSync(dir)) {
    for (const file of new Bun.Glob('**/*').scanSync({ cwd: dir, onlyFiles: true, followSymlinks: false })) {
      assets.set(prefix + file, resolve(dir, file));
    }
  }
}
const chunks = [
  '$title = ""\nroot = Col([heading, nameField, actions], 4)\nheading = Title("Name the project", "lg")\n',
  'nameField = Input($title, "Project name", "text", "A short name")\n',
  'actions = Row([useDefault, clear], 2)\nuseDefault = Button("Use the default", @Set($title, "Atlas"))\nclear = Button("Clear", @Set($title, ""))\n',
];
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 4362,
  fetch(req) {
    const url = new URL(req.url);
    const origin = req.headers.get('origin');
    if (req.method !== 'GET' || url.host !== '127.0.0.1:4362' || (origin && origin !== url.origin))
      return new Response(null, { status: 403 });
    if (url.pathname === '/reply')
      return new Response(
        (async function* () {
          for (const t of chunks) {
            yield 'data: ' + JSON.stringify({ t }) + '\n\n';
            await Bun.sleep(250);
          }
          yield 'event: end\ndata:\n\n';
        })(),
        { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } },
      );
    const path = assets.get(url.pathname === '/' ? '/index.html' : url.pathname);
    return path ? new Response(Bun.file(path)) : new Response(null, { status: 404 });
  },
});
console.log('OpenUI sample', server.url.href);
