import { $ } from 'bun';
import { copyFileSync, cpSync, existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from './exact.ts';

const revision = '5eeac16757638be21e521f48b2f6e58ae3e31743';
const ibex = '2be5c37184e81e79591aa8ccfee84085c9f7bfe3';
const parser = 'd69d6e033cfd257fd3f96a605d61edb732737464';
export const output = resolve(ROOT, 'target/exact-current');
export const sdk = resolve(output, 'sdk');
const tools = resolve(output, 'ts-tools');
export const bin = resolve(sdk, 'target/host-dev');
export const core = resolve(output, 'openui/packages/lang-core');

// Fetch only the requested commit. The released renderer keeps its own SDK and parser.
async function exportTree(repo: string, commit: string, dir: string, cache: string) {
  if (!existsSync(cache)) await $`git init --quiet --bare ${cache}`;
  if ((await $`git -C ${cache} cat-file -e ${commit}`.quiet().nothrow()).exitCode) {
    await $`git -C ${cache} fetch --depth 1 --no-tags https://github.com/${repo}.git ${commit}`;
  }
  mkdirSync(dir, { recursive: true });
  await $`git -C ${cache} archive ${commit} | tar -xf - -C ${dir}`;
}

async function dependencies() {
  const marker = Bun.file(resolve(output, 'revision'));
  if (
    !(await marker.exists()) ||
    (await marker.text()) !== revision + ibex ||
    !existsSync(resolve(sdk, 'Cargo.toml'))
  ) {
    await exportTree('expo/exact', revision, sdk, resolve(output, 'cache'));
    await $`cargo update -p ibex-bc --precise ${ibex}`.cwd(sdk);
    await Bun.write(marker, revision + ibex);
  }
  const lang = Bun.file(resolve(output, 'parser-revision'));
  if (!(await lang.exists()) || (await lang.text()) !== parser || !existsSync(resolve(core, 'dist/exact.mjs'))) {
    const dir = resolve(output, 'openui');
    await exportTree('gabimoncha/openui', parser, dir, resolve(output, 'parser-cache'));
    await $`pnpm --filter @openuidev/lang-core --filter OpenUI install --frozen-lockfile --ignore-scripts --prefer-offline`.cwd(
      dir,
    );
    await $`pnpm run build`.cwd(core);
    await Bun.write(lang, parser);
  }
}

export function stage(folder: string, dest: string, files: string[]) {
  const pkg = resolve(dest, 'node_modules/@openuidev/lang-core');
  mkdirSync(pkg, { recursive: true });
  cpSync(resolve(core, 'dist'), resolve(pkg, 'dist'), { recursive: true });
  copyFileSync(resolve(core, 'package.json'), resolve(pkg, 'package.json'));
  for (const file of ['app.contract', 'app.json', 'app.ts', ...files]) {
    cpSync(resolve(folder, file), resolve(dest, file), { recursive: true });
  }
}

function link(name: string, binary: string) {
  const path = resolve(tools, name);
  const resolved = realpathSync(binary);
  if (path === resolved) return;
  rmSync(path, { force: true });
  symlinkSync(resolved, path);
}

export async function prepare(target: string) {
  process.env.EXACT_TS_TOOLS_DIR = tools;
  process.env.CARGO_BUILD_JOBS ??= '2';
  process.env.CARGO_PROFILE_HOST_DEV_DEBUG = '0';
  process.env.CARGO_INCREMENTAL = '0';
  process.env.CARGO_NET_GIT_FETCH_WITH_CLI = 'true';
  process.env.RAYON_NUM_THREADS ??= '2';
  await dependencies();
  const platform = process.platform + '-' + process.arch;
  let esbuild = Bun.which('esbuild');
  if (!esbuild || (await $`${esbuild} --version`.text()).trim() !== '0.28.2') {
    const pkg = '@esbuild/' + platform;
    esbuild = resolve(tools, 'node_modules', pkg, 'bin/esbuild');
    if (!existsSync(esbuild)) {
      await Bun.write(
        resolve(tools, 'package.json'),
        JSON.stringify({ private: true, dependencies: { [pkg]: '0.28.2' } }),
      );
      await $`${process.execPath} install --ignore-scripts`.cwd(tools);
    }
  }
  mkdirSync(resolve(tools, 'bin'), { recursive: true });
  mkdirSync(resolve(tools, 'lib'), { recursive: true });
  link('bin/esbuild', esbuild);
  process.env.PATH = resolve(tools, 'bin') + ':' + process.env.PATH;
  link('lib/tsc', resolve(ROOT, 'node_modules/@typescript', 'typescript-' + platform, 'lib/tsc'));
  const host = [
    '-p',
    target === 'terminal'
      ? 'exact-tui-stub'
      : target === 'ios'
        ? 'exact-apple-tool'
        : target === 'android'
          ? 'exact-android-tool'
          : 'exact-cli',
  ];
  await $`cargo build --locked --profile host-dev -p contract -p exact-js-ts-build ${host} --bins`.cwd(sdk);
  link('bin/exact-ts-build', resolve(bin, 'exact-ts-build'));
}
