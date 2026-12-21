// `bun run movie:mobile` holds the project's heavy lock for the whole build.
import { $ } from 'bun';
import { copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { cases } from '../experiments/exact3-mobile/oracle.ts';
import * as reference from '@openuidev/lang-core';
import { pairs } from '../apps/server/booking.ts';
import { films, program } from '../apps/server/movie-program.ts';
import { boxOffice } from '../apps/server/movie.ts';
import { generate } from '../experiments/exact3-mobile/conformance/cases.ts';
import { defaultLibrary } from '../packages/openui-exact/src/index.ts';
import { bin, output, sdk, prepare, stage } from './ibex-sdk.ts';
import { ROOT } from './exact.ts';

const target = process.argv[2] ?? 'test';
if (!['ios', 'android', 'web', 'macos', 'linux', 'windows', 'test'].includes(target))
  throw new Error('Usage: bun run movie:mobile [test|ios|android|web|macos|linux|windows]');
const src = resolve(ROOT, 'experiments/exact3-mobile');
const offline = target === 'linux' || target === 'windows';
const app = resolve(output, offline ? target : 'app');
async function prepareMovie() {
  await prepare(target);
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

await prepareMovie();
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
