import { terminalViews } from '../apps/ibex/terminal/views.ts';
import { $ } from 'bun';
import { cpSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { HOSTS, views } from '../packages/openui-exact-ibex/views/index.ts';
import { PACKAGE } from './exact.ts';
import { bundle } from './ibex-bundle.ts';
import { core, output } from './ibex-sdk.ts';

export const root = resolve(output, 'renderer');
export const pkg = resolve(root, 'package');

export async function makePackage() {
  rmSync(pkg, { recursive: true, force: true });
  mkdirSync(pkg, { recursive: true });
  const name = 'openui-exact-ibex';
  await Bun.write(
    resolve(pkg, 'package.json'),
    JSON.stringify(
      {
        name,
        version: '0.1.0-preview.1',
        bin: { 'openui-exact-ibex': './prepare.mjs' },
        type: 'module',
        license: 'SEE LICENSE IN LICENSE',
        main: './index.mjs',
        types: './index.d.ts',
        exports: { '.': { types: './index.d.ts', import: './index.mjs' } },
        files: [
          'modules',
          'openui-assets',
          'index.mjs',
          'index.d.ts',
          'schema.d.ts',
          '*.contract',
          'OPENUI-LICENSE',
          'prepare.mjs',
          'serve.mjs',
          'starter.json',
          'starter.ts',
        ],
      },
      null,
      2,
    ),
  );
  copyFileSync(resolve(PACKAGE, 'LICENSE'), resolve(pkg, 'LICENSE'));
  copyFileSync(resolve(PACKAGE, '../openui-exact-ibex/README.md'), resolve(pkg, 'README.md'));
  copyFileSync(resolve(core, '../../LICENSE'), resolve(pkg, 'OPENUI-LICENSE'));
  const declarations = await Bun.file(resolve(PACKAGE, '../openui-exact-ibex/index.d.ts')).text();
  await Bun.write(resolve(pkg, 'index.d.ts'), declarations.replace('../openui-exact/src/schema', './schema'));
  copyFileSync(resolve(PACKAGE, 'dist/src/schema.d.ts'), resolve(pkg, 'schema.d.ts'));
  await Bun.write(resolve(root, 'bridge.mjs'), await bundle());
  const parser = resolve(core, 'dist/exact.mjs');
  const esbuild = resolve(output, 'ts-tools/bin/esbuild');
  await $`${esbuild} bridge.mjs --bundle --platform=neutral --format=esm --target=es2022 --alias:@openuidev/lang-core/exact=${parser} --outfile=package/index.mjs`.cwd(
    root,
  );
  await Bun.write(resolve(pkg, 'terminal.contract'), terminalViews());
  for (const file of ['stream.contract', 'starter.contract', 'prepare.mjs', 'serve.mjs'])
    copyFileSync(resolve(PACKAGE, '../openui-exact-ibex', file), resolve(pkg, file));
  const demo = resolve(PACKAGE, '../../apps/ibex');
  const manifest = await Bun.file(resolve(demo, 'app.json')).json();
  manifest.app.id = 'dev.openui.exact3.starter';
  await Bun.write(resolve(pkg, 'starter.json'), JSON.stringify(manifest, null, 2));
  const source = await Bun.file(resolve(demo, 'app.ts')).text();
  await Bun.write(
    resolve(pkg, 'starter.ts'),
    source
      .replace('../../packages/openui-exact-ibex/runtime.ts', 'openui-exact-ibex')
      .replaceAll('renderOpenUI', 'renderNativeOpenUI'),
  );
  cpSync(resolve(PACKAGE, '../openui-exact-ibex/modules'), resolve(pkg, 'modules'), { recursive: true });
  const web = 'modules/illustration/web/index.mjs';
  // The static web publisher requires the complete JS graph. Keep the
  // existing MapLibre view and include the SDK in this provider's bundle.
  const provider = await Bun.build({
    entrypoints: [resolve(PACKAGE, '../openui-exact-ibex', web)],
    target: 'browser',
    format: 'esm',
    minify: true,
    plugins: [
      {
        name: 'static-maplibre',
        setup(build) {
          build.onLoad({ filter: /openui-exact\/web\/index\.js$/ }, async ({ path }) => {
            const code = await Bun.file(path).text();
            const load = "const sdk = await import(url('maplibre-gl.mjs'));";
            if (!code.includes(load)) throw new Error('MapLibre loader changed');
            return { contents: "import * as sdk from 'maplibre-gl';\n" + code.replace(load, ''), loader: 'js' };
          });
        },
      },
    ],
  });
  if (provider.outputs.length !== 1) throw new Error('Expected one web provider');
  await Bun.write(resolve(pkg, web), provider.outputs[0]!);
  mkdirSync(resolve(pkg, 'openui-assets'), { recursive: true });
  for (const file of ['maplibre-gl-worker.mjs', 'maplibre-gl.css', 'maplibre-LICENSE.txt']) {
    copyFileSync(resolve(PACKAGE, 'dist', file), resolve(pkg, 'openui-assets', file));
  }
  for (const host of HOSTS) {
    await Bun.write(resolve(pkg, host + '.contract'), views(host));
    if (['ios', 'android', 'macos', 'web'].includes(host)) {
      await Bun.write(resolve(pkg, host + '-native.contract'), views(host, true));
    }
  }
  await $`${process.execPath} pm pack --quiet --destination ${root}`.cwd(pkg);
  return resolve(root, name + '-0.1.0-preview.1.tgz');
}
