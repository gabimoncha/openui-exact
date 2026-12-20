// `bun run movie:mobile` holds the project's heavy lock for the whole build.
import { $ } from 'bun';
import { copyFileSync, cpSync, existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { cases } from '../experiments/exact3-mobile/oracle.ts';
import * as reference from '@openuidev/lang-core';
import { pairs } from '../apps/server/booking.ts';
import { films, program } from '../apps/server/movie-program.ts';
import { boxOffice } from '../apps/server/movie.ts';
import { generate } from '../experiments/exact3-mobile/conformance/cases.ts';
import { defaultLibrary } from '../packages/openui-exact/src/index.ts';
import { ROOT } from './exact.ts';

const target = process.argv[2] ?? 'test';
if (!['ios', 'android', 'web', 'macos', 'linux', 'windows', 'test'].includes(target))
  throw new Error('Usage: bun run movie:mobile [test|ios|android|web|macos|linux|windows]');
const revision = 'a2f38dc35173c0de8f4d33451ae017f2c9bffb4c';
const ibex = 'f634cf44ab06c09d49f0ddd05dd2d65f23ee4b47';
const parser = '7c167671599ed8846d0dd667c22e74a1abd9829b';
const src = resolve(ROOT, 'experiments/exact3-mobile');
const output = resolve(ROOT, 'target/exact-current');
const sdk = resolve(output, 'sdk');
const offline = target === 'linux' || target === 'windows';
const app = resolve(output, offline ? target : 'app');
const tools = resolve(output, 'ts-tools');
const bin = resolve(sdk, 'target/host-dev');
const core = resolve(output, 'openui/packages/lang-core');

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

function stage(folder: string, dest: string, files: string[]) {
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
  rmSync(path, { force: true });
  symlinkSync(realpathSync(binary), path);
}

async function prepare() {
  mkdirSync(app, { recursive: true });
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
  link('lib/tsc', resolve(ROOT, 'node_modules/@typescript', 'typescript-' + platform, 'lib/tsc'));
  const host = [
    '-p',
    target === 'ios' ? 'exact-apple-tool' : target === 'android' ? 'exact-android-tool' : 'exact-cli',
  ];
  await $`cargo build --locked --profile host-dev -p contract -p exact-js-ts-build ${host} --bins`.cwd(sdk);
  link('bin/exact-ts-build', resolve(bin, 'exact-ts-build'));
  stage(src, app, ['app.forma', 'assets']);
  const prices = Object.entries(films).map(([mood, { price }]) => ({ mood, price }));
  const schema = JSON.stringify(defaultLibrary.spec.schema);
  await Bun.write(
    resolve(app, 'catalog.ts'),
    [
      'const schema = JSON.parse(' + JSON.stringify(schema) + ');',
      'const pairs = ' + JSON.stringify(pairs) + ';',
      'const prices = ' + JSON.stringify(prices) + ';',
      'export default { schema, pairs, prices };',
    ].join('\n'),
  );
}

// Linux rejects HTTP beside app.ts and Windows does not allow automatic
// loopback reads. Only swap the transport. Ibex still receives raw Lang.
async function desktop() {
  const entry = resolve(app, 'app.contract');
  const source = await Bun.file(entry).text();
  let contract = source.replace(/^source reply\(.*\n  url .*\n\n/m, '');
  if (contract === source) throw new Error('Expected the Movie Night HTTP source');
  if (target === 'windows') {
    // The Windows preview cannot load app images. Keep the screen label.
    contract = contract.replace(/^ +image "assets\/[^"]+"[^\n]*\n(?: +[\w-]+=.*\n)+/gm, '');
  }
  await Bun.write(entry, contract);
  const shows = (Object.keys(films) as (keyof typeof films)[]).map((mood) => ({
    mood,
    lines: program(mood, 'Tomorrow', []),
  }));
  const ts = Bun.file(resolve(app, 'app.ts'));
  await Bun.write(
    ts,
    (await ts.text()) +
      `
const shows = ${JSON.stringify(shows)};
export const reply: TypeScriptSources['reply'] = (mood, _run, part) => {
  const lines = shows.find((s) => s.mood === mood)!.lines;
  const end = part === 0 ? 2 : part === 1 ? 4 : lines.length;
  return { text: lines.slice(0, end).join('\\n') + '\\n', done: part === 2 };
};
`,
  );
}

// Exercise the real HTTP shape and the clock-driven polling loop offline.
async function journeys() {
  const request = boxOffice(() => Date.UTC(2026, 11, 20));
  const answers: string[] = [];
  for (const [mood, run] of [
    ['space', 1],
    ['space', 3],
    ['comedy', 3],
  ] as const) {
    for (const part of [0, 1, 2]) {
      const url = `http://127.0.0.1:4360/recommend?mood=${mood}&run=${run}&part=${part}`;
      const response = await request(new Request(url));
      if (!response.ok) throw new Error('Missing reply for ' + url);
      answers.push(`answer fetch "${url}" with 200 ${await response.text()}`);
    }
  }
  const tests =
    (await Bun.file(resolve(src, 'app.test.contract')).text()) +
    '\n' +
    (await Bun.file(resolve(src, 'network.test.contract')).text());
  await Bun.write(resolve(app, 'app.test.contract'), answers.join('\n') + '\n\n' + tests);
  await $`${bin}/exact test`.cwd(app);
}

process.env.EXACT_TS_TOOLS_DIR = tools;
process.env.CARGO_BUILD_JOBS ??= '2';
process.env.CARGO_PROFILE_HOST_DEV_DEBUG = '0';
process.env.CARGO_INCREMENTAL = '0';
process.env.CARGO_NET_GIT_FETCH_WITH_CLI = 'true';
process.env.RAYON_NUM_THREADS ??= '2';
await prepare();
const contract = resolve(bin, 'contract');
const entry = resolve(app, 'app.contract');
await $`${contract} fmt --check ${entry}`;
if (target === 'web') {
  const file = Bun.file(resolve(app, 'app.json'));
  await Bun.write(file, JSON.stringify({ ...(await file.json()), modules: ['app-sources'] }));
  rmSync(resolve(output, 'web'), { recursive: true, force: true });
  await $`${bin}/exact --static-web build . --out ${output}/web`.cwd(app);
} else if (target === 'macos') {
  process.env.DEVELOPER_DIR ??= (await $`xcode-select -p`.text()).trim();
  await $`${bin}/exact build macos`.cwd(app);
} else if (offline) {
  await desktop();
  if (target === 'linux') {
    copyFileSync(resolve(src, 'app.test.contract'), resolve(app, 'app.test.contract'));
    await $`${bin}/exact check linux`.cwd(app);
    await $`${bin}/exact test`.cwd(app);
  } else {
    const example = resolve(sdk, 'host/windows/examples');
    mkdirSync(example, { recursive: true });
    await $`${contract} build ${entry} --target windows -o ${app}/app.plan`;
    copyFileSync(resolve(src, 'windows.rs'), resolve(example, 'movie_windows.rs'));
    for (const ext of ['plan', 'ibc']) copyFileSync(resolve(app, 'app.' + ext), resolve(example, 'movie.' + ext));
    await $`cargo run --locked --profile host-dev -p exact-windows --features script --example movie_windows -- --test`.cwd(
      sdk,
    );
  }
} else if (target === 'android') {
  const bars = resolve(src, 'android-bars.patch');
  await $`patch -s -p1 -i ${bars}`.cwd(sdk);
  try {
    await $`android/hybrid/build.sh ${app} --out ${output}/movie-night.apk --profile host-dev --allow-cleartext`.cwd(
      sdk,
    );
  } finally {
    await $`patch -s -R -p1 -i ${bars}`.cwd(sdk);
  }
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
    const suite = resolve(output, 'conformance');
    stage(resolve(src, 'conformance'), suite, ['run.ts']);
    await $`${contract} build ${suite}/app.contract -o ${suite}/app.plan --target android`;
    await Bun.write(resolve(suite, 'cases.json'), JSON.stringify(generate(reference)));
    copyFileSync(resolve(src, 'conformance/verify.rs'), resolve(sdk, 'js/ibex/examples/openui_conformance.rs'));
    await $`cargo run --locked --profile host-dev -p exact-js-ibex --example openui_conformance -- ${suite}`.cwd(sdk);
    await journeys();
  } else {
    const tool = resolve(bin, 'exact-apple-tool');
    const product = await $`${tool} build simulator core --app ${entry} development`.cwd(sdk).json();
    const dest = resolve(output, 'Movie Night.app');
    const bundle: string = product.result.bundle;
    const id = await $`plutil -extract CFBundleIdentifier raw ${bundle}/Info.plist`.text();
    if (id.trim() !== 'dev.openui.exact3.movie') throw new Error('Unexpected simulator app identifier');
    rmSync(dest, { recursive: true, force: true });
    cpSync(bundle, dest, { recursive: true });
    console.log(dest);
  }
}
