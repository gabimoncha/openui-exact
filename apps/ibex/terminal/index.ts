// Stages and builds the Ibex terminal app. The caller holds the heavy lock
// and has built the SDK's `contract` and `exact-tui-stub` packages
// (`exact-tui-stub` and `exact-tui-build`) into <sdk>/target/host-dev.
import { $ } from 'bun';
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { recordings } from '../recordings.ts';

const here = import.meta.dir;
const FILES = ['index.mjs', 'index.d.ts', 'schema.d.ts', 'package.json'];

/**
 * Stages the terminal app into the empty folder `app`, with the renderer
 * package `pkg` as `node_modules/openui-exact-ibex`, then checks its Contract
 * for the terminal and builds `app/openui-terminal` with `sdk`'s binaries.
 */
export async function terminal(app: string, pkg: string, sdk: string): Promise<void> {
  if (existsSync(app) && readdirSync(app).length) throw new Error(`${app} is not empty`);
  for (const file of FILES) {
    if (!existsSync(resolve(pkg, file))) throw new Error(`The renderer package has no ${file}: ${pkg}`);
  }
  // `contract build` type-checks app.ts through bin/exact-ts-build there.
  if (!process.env.EXACT_TS_TOOLS_DIR) throw new Error('Set EXACT_TS_TOOLS_DIR (tools/ibex-sdk.ts prepare() does)');
  const bin = resolve(sdk, 'target/host-dev');
  for (const tool of ['contract', 'exact-tui-build', 'exact-tui-stub']) {
    if (!existsSync(resolve(bin, tool))) throw new Error(`Build ${tool} first: ${bin}`);
  }
  const dest = resolve(app, 'node_modules/openui-exact-ibex');
  mkdirSync(dest, { recursive: true });
  for (const file of FILES) cpSync(resolve(pkg, file), resolve(dest, file));

  // A patch reply (one with a base) needs its base's checkpoint: the menu,
  // like apps/ibex's, plays whole replies only.
  const shows = recordings()
    .filter((r) => r.base === '')
    .map(({ name, library, chunks }) => ({ name, library, chunks }));
  await Bun.write(resolve(app, 'shows.ts'), `export function recordings(){return ${JSON.stringify(shows)}}\n`);
  const script = await Bun.file(resolve(here, 'app.ts')).text();
  await Bun.write(
    resolve(app, 'app.ts'),
    script
      .replace('../../../packages/openui-exact-ibex/runtime.ts', 'openui-exact-ibex')
      .replace('../recordings.ts', './shows'),
  );
  const contract =
    (await Bun.file(resolve(here, 'app.contract')).text()) +
    '\n' +
    (await Bun.file(resolve(pkg, 'terminal.contract')).text());
  const entry = resolve(app, 'terminal.contract');
  await Bun.write(entry, contract);

  await $`${bin}/contract build ${entry} --surface terminal -o ${resolve(app, 'app.plan')} --errors-only`.cwd(app);
  await $`${bin}/exact-tui-build build ${entry} ${resolve(app, 'app.ts')} -o ${resolve(app, 'openui-terminal')} --mode fullscreen --stub ${bin}/exact-tui-stub`.cwd(
    app,
  );
}

if (import.meta.main) {
  const [app, pkg, sdk] = process.argv.slice(2);
  if (!app || !pkg || !sdk)
    throw new Error('Usage: bun apps/ibex/terminal/index.ts <empty app dir> <renderer package> <sdk>');
  await terminal(resolve(app), resolve(pkg), resolve(sdk));
}
