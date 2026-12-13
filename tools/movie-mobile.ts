// Run through `bun run movie:mobile test|ios|android` under the heavy lock.
// Keep Exact 3, the patched Android shell, and every artifact out of vendor/exact.
import { $ } from 'bun';
import { copyFileSync, cpSync, existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { cases } from '../experiments/exact3-mobile/oracle.ts';
import { schedule } from '../experiments/exact3-mobile/prepare.ts';
import { ROOT } from './exact.ts';

const target = process.argv[2] ?? 'test';
if (!['ios', 'android', 'test'].includes(target)) throw new Error('Usage: bun run movie:mobile [test|ios|android]');
const revision = '3fb8482bff6d2d912ae53d98159837cc0e51133b';
const src = resolve(ROOT, 'experiments/exact3-mobile');
const output = resolve(ROOT, 'target/exact3-mobile');
const upstream = resolve(output, 'upstream');
const sdk = resolve(output, 'exact3');
const app = resolve(output, 'app');
const tools = resolve(output, 'ts-tools');
const bin = resolve(sdk, 'target/host-dev');
const patch = resolve(src, 'android-ibex.patch');

// Export a pinned tree. The upstream checkout is only a local object cache.
async function exportSdk() {
  const marker = Bun.file(resolve(output, 'revision'));
  const stamp = revision + ':' + new Bun.CryptoHasher('sha256').update(await Bun.file(patch).bytes()).digest('hex');
  if (existsSync(resolve(sdk, 'Cargo.toml')) && (await marker.exists()) && (await marker.text()) === stamp) return;
  if (!existsSync(upstream)) await $`git init --quiet --bare ${upstream}`;
  if ((await $`git -C ${upstream} cat-file -e ${revision}`.quiet().nothrow()).exitCode) {
    await $`git -C ${upstream} fetch --depth 1 --no-tags https://github.com/expo/exact3.git ${revision}`;
  }
  mkdirSync(sdk, { recursive: true });
  await $`git -C ${upstream} archive ${revision} | tar -xf - -C ${sdk}`;
  await $`patch -s -p1 -i ${patch}`.cwd(sdk);
  await Bun.write(marker, stamp);
}

function link(name: string, binary: string) {
  const path = resolve(tools, name);
  rmSync(path, { force: true });
  symlinkSync(realpathSync(binary), path);
}

async function prepare() {
  mkdirSync(app, { recursive: true });
  await exportSdk();
  const platform = process.platform + '-' + process.arch;
  const esbuild = Bun.which('esbuild');
  if (!esbuild || (await $`${esbuild} --version`.text()).trim() !== '0.28.2') {
    throw new Error('Put esbuild 0.28.2 on PATH for the Exact 3 TypeScript driver.');
  }
  mkdirSync(resolve(tools, 'bin'), { recursive: true });
  mkdirSync(resolve(tools, 'lib'), { recursive: true });
  link('bin/esbuild', esbuild);
  link('lib/tsc', resolve(ROOT, 'node_modules/@typescript', 'typescript-' + platform, 'lib/tsc'));
  const host = target === 'test' ? [] : ['-p', target === 'ios' ? 'exact-apple-tool' : 'exact-android-tool'];
  await $`cargo build --locked --profile host-dev -p contract -p exact-js-ts-build ${host} --bins`.cwd(sdk);
  link('bin/exact-ts-build', resolve(bin, 'exact-ts-build'));
  for (const file of ['app.contract', 'app.forma', 'app.json', 'app.ts', 'selection.ts']) {
    copyFileSync(resolve(src, file), resolve(app, file));
  }
  cpSync(resolve(src, 'assets'), resolve(app, 'assets'), { recursive: true });
  const types = `import type { Interaction } from './selection';
import type { MovieFrame } from './app.contract';
type Show = { mood: string; price: number; frames: MovieFrame[]; interaction: Interaction };
const schedule: { shows: Show[]; pairs: string[] } = `;
  await Bun.write(resolve(app, 'schedule.ts'), types + JSON.stringify(schedule()) + ';\nexport default schedule;\n');
}

process.env.EXACT_TS_TOOLS_DIR = tools;
process.env.CARGO_BUILD_JOBS ??= '2';
process.env.CARGO_INCREMENTAL = '0';
process.env.CARGO_NET_GIT_FETCH_WITH_CLI = 'true';
process.env.RAYON_NUM_THREADS ??= '2';
if (target === 'test') await $`${process.execPath} test ${src}/prepare.test.ts`;
await prepare();
const contract = resolve(bin, 'contract');
const entry = resolve(app, 'app.contract');
await $`${contract} fmt --check ${entry}`;
if (target === 'android') {
  await $`android/hybrid/build.sh ${app} --out ${output}/movie-night.apk --profile host-dev`.cwd(sdk);
} else {
  await $`${contract} build ${entry} -o ${app}/app.plan --target ios`;
  if (target === 'test') {
    const plan = () => Bun.file(resolve(app, 'app.plan')).bytes();
    const bytecode = () => Bun.file(resolve(app, 'app.ibc')).bytes();
    const iosPlan = Buffer.from(await plan());
    const iosCode = Buffer.from(await bytecode());
    await $`${contract} build ${entry} -o ${app}/app.plan --target android`;
    if (!iosPlan.equals(await plan()) || !iosCode.equals(await bytecode())) {
      throw new Error('The mobile targets differ. Check each plan and bytecode pair separately.');
    }
    await Bun.write(resolve(app, 'cases.json'), JSON.stringify(await cases()));
    mkdirSync(resolve(sdk, 'js/ibex/examples'), { recursive: true });
    copyFileSync(resolve(src, 'verify.rs'), resolve(sdk, 'js/ibex/examples/movie.rs'));
    await $`cargo run --locked --profile host-dev -p exact-js-ibex --example movie -- ${app}`.cwd(sdk);
  } else {
    const tool = resolve(bin, 'exact-apple-tool');
    const product = await $`${tool} build simulator core --app ${entry}`.cwd(sdk).json();
    // The upstream simulator tool always outputs Hello.app with a shared ID.
    // Give this experiment its own identity so it can't replace another sample.
    const dest = resolve(output, 'Movie Night.app');
    const manifest = await Bun.file(resolve(app, 'app.json')).json();
    rmSync(dest, { recursive: true, force: true });
    cpSync(product.result.bundle, dest, { recursive: true });
    await $`plutil -replace CFBundleIdentifier -string ${manifest.app.id} ${dest}/Info.plist`;
    await $`plutil -replace CFBundleName -string ${manifest.app.name} ${dest}/Info.plist`;
    await $`codesign --force --sign - ${dest}`;
    console.log(dest);
  }
}
