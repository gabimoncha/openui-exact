import { terminal } from '../apps/ibex/terminal/index.ts';
// Run via bun run ibex under the heavy lock. Everything specific to Exact 3
// lives outside vendor/exact and the published Exact 2 package.
import { $ } from 'bun';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { verify } from './ibex-verify.ts';
import { ROOT } from './exact.ts';
import { bin, sdk, prepare } from './ibex-sdk.ts';
import { makePackage, root, pkg } from './ibex-package.ts';
import { recordings } from '../apps/ibex/recordings.ts';

const target = process.argv[2] ?? 'test';
const host = target === 'test' ? 'ios' : target;
const source = resolve(ROOT, 'apps/ibex');
const dir = resolve(root, target);
const renderer = resolve(dir, 'node_modules/openui-exact-ibex');
const entry = resolve(dir, 'app.contract');
const offline = host === 'linux' || host === 'windows';

// Exercise the installed executable outside the workspace. A local tar
// extraction would hide missing files and package-manager symlink issues.
async function consumer(archive: string) {
  const app = mkdtempSync(resolve(tmpdir(), 'openui-ibex-'));
  try {
    await Bun.write(resolve(app, 'package.json'), '{"private":true}\n');
    await $`${process.execPath} add --ignore-scripts --linker hoisted ${archive}`.cwd(app);
    await $`${process.execPath} run openui-exact-ibex ios`.cwd(app);
    await $`${bin}/contract build app.contract --target ios -o app.plan --errors-only`.cwd(app);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

async function stage(archive: string, viewHost = host) {
  rmSync(renderer, { recursive: true, force: true });
  mkdirSync(renderer, { recursive: true });
  await $`tar -xf ${archive} -C ${renderer} --strip-components=1`;
  const manifest = await Bun.file(resolve(source, 'app.json')).json();
  if (offline) delete manifest.grants;
  const native = ['ios', 'android', 'macos', 'web'].includes(viewHost);
  if (native) {
    manifest.packages = ['local/illustration', 'local/feed'];
    cpSync(resolve(renderer, 'modules'), resolve(dir, 'modules'), { recursive: true });
  }
  if (viewHost === 'web') manifest.modules = ['app-sources'];
  await Bun.write(resolve(dir, 'app.json'), JSON.stringify(manifest, null, 2));
  let script = (await Bun.file(resolve(source, 'app.ts')).text()).replace(
    '../../packages/openui-exact-ibex/runtime.ts',
    'openui-exact-ibex',
  );
  let contract = await Bun.file(resolve(source, 'app.contract')).text();
  if (!offline && process.argv.includes('--custom'))
    contract = contract.replace('["airport","race"', '["custom","airport","race"');
  if (native) script = script.replaceAll('renderOpenUI', 'renderNativeOpenUI');
  let stream = await Bun.file(resolve(renderer, 'stream.contract')).text();
  if (offline || target === 'test') {
    const replay = await Bun.file(resolve(source, 'offline.contract')).text();
    stream =
      'type Packet = { library: string, text: string, done: bool }\n' +
      stream
        .replace('  action receive(value: string):', replay + '\n  action receive(value: string):')
        .replace(/        if owner != endpoint \|\| .*\n          openui-feed.*\n/, '');

    const data = recordings()
      .filter((show) => !show.base)
      .map(({ name, library, chunks }) => ({ name, library, chunks }));
    script += `
const examples = ${JSON.stringify(data)};
export const program: TypeScriptSources['program'] = (name, _run, part) => {
  const {library,chunks} = examples.find(e=>e.name===name)!;
  const end = Math.min(chunks.length,Math.ceil(chunks.length*(part+1)/6));
  return {library,text:chunks.slice(0,end).join(''),done:end===chunks.length};
};
`;
  } else contract += '\nuse openui-feed from "local/feed"\n';
  contract += '\n' + stream;
  await Bun.write(resolve(dir, 'app.ts'), script);
  await Bun.write(
    entry,
    contract + '\n' + (await Bun.file(resolve(renderer, viewHost + (native ? '-native' : '') + '.contract')).text()),
  );
}

async function test(viewHost = host) {
  let tests = await Bun.file(resolve(source, 'app.test.contract')).text();
  if (viewHost === 'android') tests += '\n' + (await Bun.file(resolve(source, 'android.test.contract')).text());
  // A correct JS result can still fail when the presenter evaluates a
  // binding. Mount every other complete recording through the actual view.
  for (const show of recordings()) {
    if (show.base || tests.includes('tap "demo-' + show.name + '"')) continue;
    tests += `
test "Mount ${show.name}":
  tap "demo-${show.name}"
  clock data
  clock +1200
  clock data
  expect tree missing "streaming"
  expect tree missing "reply-error"
  expect tree has "${show.name}:root"
  expect tree missing "failure"
`;
  }
  await Bun.write(resolve(dir, 'app.test.contract'), tests);
  console.log(`Testing ${viewHost} Contract views`);
  await $`${bin}/exact test`.cwd(dir);
}

if (!['test', 'ios', 'android', 'web', 'macos', 'linux', 'windows', 'pack', 'terminal'].includes(target))
  throw new Error('Unknown Ibex target');
await prepare(target);
const archive = await makePackage();
if (target === 'pack') console.log(archive);
else if (target === 'terminal') {
  rmSync(dir, { recursive: true, force: true });
  await terminal(dir, pkg, sdk);
} else {
  await stage(archive);
  if (target === 'test') {
    await consumer(archive);
    await verify(archive);
    await test();
    await stage(archive, 'android');
    await test('android');
  } else if (host === 'web') {
    rmSync(resolve(root, 'web-site'), { recursive: true, force: true });
    await $`${bin}/exact --static-web build . --out ${root}/web-site`.cwd(dir);
    cpSync(resolve(renderer, 'openui-assets'), resolve(root, 'web-site/openui-assets'), { recursive: true });
  } else if (host === 'ios') {
    const build = await $`${bin}/exact-apple-tool build simulator core --app ${entry} development`.cwd(sdk).json();
    const dest = resolve(root, 'OpenUI.app');
    rmSync(dest, { recursive: true, force: true });
    cpSync(build.result.bundle, dest, { recursive: true });
    console.log(dest);
  } else if (host === 'android') {
    await $`android/hybrid/build.sh ${dir} --out ${root}/openui.apk --profile host-dev --allow-cleartext`.cwd(sdk);
  } else if (host === 'macos') {
    process.env.DEVELOPER_DIR ??= (await $`xcode-select -p`.text()).trim();
    await $`${bin}/exact build macos`.cwd(dir);
  } else {
    const example = resolve(sdk, 'host', host, 'examples');
    mkdirSync(example, { recursive: true });
    await $`${bin}/contract build ${entry} -o ${dir}/app.plan --target ${host}`;
    for (const ext of ['plan', 'ibc']) copyFileSync(resolve(dir, 'app.' + ext), resolve(example, 'openui.' + ext));
    const name = 'openui_' + host;
    copyFileSync(resolve(source, host + '.rs'), resolve(example, name + '.rs'));
    const features = host === 'linux' ? 'script-worker' : 'script';
    await $`cargo run --locked --profile host-dev -p exact-${host} --features ${features} --example ${name} -- --test`.cwd(
      sdk,
    );
    if (host === 'linux') {
      await $`${bin}/exact check linux`.cwd(dir);
      await test();
    }
  }
}
