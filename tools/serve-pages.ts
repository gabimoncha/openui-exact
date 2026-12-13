// Serve the exact release files under their GitHub Pages prefix. No route
// fallback or API, so a broken asset path or a box office call fails the test.
import { Glob } from 'bun';

const root = 'dist/openui-exact';
if (!(await Bun.file(root + '/movie-night/index.html').exists())) throw new Error('Run bun run pages:build first.');
const files = new Map<string, string>();
for (const path of new Glob('**/*').scanSync({ cwd: root, onlyFiles: true, dot: true })) {
  const url = '/openui-exact/' + path.replaceAll('\\', '/');
  files.set(url, root + '/' + path);
  if (url.endsWith('/index.html')) files.set(url.slice(0, -'index.html'.length), root + '/' + path);
}
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.argv[2] ?? 0),
  fetch(request) {
    const file = files.get(new URL(request.url).pathname);
    return file && request.method === 'GET' ? new Response(Bun.file(file)) : new Response(null, { status: 404 });
  },
});
console.log(new URL('/openui-exact/', server.url).href);
