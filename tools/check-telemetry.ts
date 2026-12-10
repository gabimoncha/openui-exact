// Checks the web bundle of openui-exact, as an Exact app's data module would
// carry it (lang-core and zod inside): it imports no React, DOM or Node
// module, and lang-core's runtime telemetry sends nothing.
//
//   bun tools/check-telemetry.ts
//
// lang-core sends usage events only when a `process` global has
// OPENUI_RUNTIME_TELEMETRY_ENABLED set and OPENUI_TELEMETRY_DISABLED unset.
// The bundle runs three times with `fetch` recorded and sampling forced on:
// with no `process` (as on Exact's web and Hermes engines), with the opt-in
// and the repo's OPENUI_TELEMETRY_DISABLED=1, and with the opt-in alone. The
// first two must send nothing; the third must send, which proves the probe
// sees telemetry when it is on.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { PACKAGE } from './exact.ts';

type Case = 'no-process' | 'disabled' | 'enabled';

async function probe(bundle: string, which: Case): Promise<number> {
  const calls: unknown[] = [];
  const saw = Promise.withResolvers<void>();
  globalThis.fetch = (async (...args: unknown[]) => {
    calls.push(args);
    saw.resolve();
    return new Response('{}');
  }) as typeof fetch;
  Math.random = () => 0;
  const env: Record<string, string> = {};
  if (which !== 'no-process') env.OPENUI_RUNTIME_TELEMETRY_ENABLED = '1';
  if (which === 'disabled') env.OPENUI_TELEMETRY_DISABLED = '1';
  const real = globalThis.process;
  Object.defineProperty(globalThis, 'process', {
    value: which === 'no-process' ? undefined : { ...real, env },
    configurable: true,
    writable: true,
  });
  const mod = (await import(bundle)) as typeof import('../packages/openui-exact/src/index.ts');
  for (const library of Object.values(mod.libraries)) mod.generatePrompt(library);
  const bridge = mod.createOpenUIBridge({ library: mod.fixturesLibrary });
  for (let i = 0; i < 20; i++) bridge.view(`m${i}`, 'root = Stack([Text("hi")])', true);
  // Telemetry posts after a microtask and a hash; negative cases wait 200 ms,
  // while the positive case finishes as soon as fetch fires (after microtasks).
  if (which === 'enabled') await Promise.race([saw.promise.then(() => Bun.sleep(20)), Bun.sleep(200)]);
  else await Bun.sleep(200);
  Object.defineProperty(globalThis, 'process', { value: real, configurable: true, writable: true });
  return calls.length;
}

if (process.argv[2] === '--probe') {
  const sent = await probe(process.argv[3]!, process.argv[4] as Case);
  console.log(sent);
  process.exit(0);
}

const dir = mkdtempSync(resolve(tmpdir(), 'openui-exact-bundle-'));
try {
  const built = await Bun.build({
    entrypoints: [resolve(PACKAGE, 'src/index.ts')],
    outdir: dir,
    target: 'browser',
    format: 'esm',
  });
  if (!built.success) {
    for (const log of built.logs) console.error(log);
    process.exit(1);
  }
  const bundle = resolve(dir, 'index.js');
  const text = await Bun.file(bundle).text();
  const problems: string[] = [];
  const imports = [
    ...text.matchAll(/(?:^|\n)\s*import\b[^;]*?from\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g),
  ];
  for (const m of imports) problems.push(`the bundle imports ${m[1] ?? m[2]}`);
  if (/\bfrom\s*["']react/.test(text)) problems.push('the bundle imports React');

  const run = async (which: Case): Promise<number> => {
    const proc = Bun.spawn([process.execPath, import.meta.path, '--probe', bundle, which], {
      env: { PATH: process.env.PATH ?? '' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    const out = stdout.trim();
    if (code !== 0 || !/^\d+$/.test(out)) throw new Error(`probe ${which}: ${stderr}${out}`);
    return Number(out);
  };
  const [noProcess, disabled, enabled] = await Promise.all([run('no-process'), run('disabled'), run('enabled')]);
  const counts = { 'no-process': noProcess, disabled, enabled };
  if (counts['no-process'] > 0)
    problems.push(`with no process global, telemetry sent ${counts['no-process']} requests`);
  if (counts.disabled > 0)
    problems.push(`with OPENUI_TELEMETRY_DISABLED=1, telemetry sent ${counts.disabled} requests`);
  if (counts.enabled === 0) problems.push('the probe saw no request with telemetry opted in: it cannot see telemetry');
  const kb = (text.length / 1024).toFixed(0);
  if (problems.length) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }
  console.log(
    `bundle ${kb} KB, no imports; telemetry requests: ${counts['no-process']} without process, ${counts.disabled} disabled, ${counts.enabled} opted in`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
