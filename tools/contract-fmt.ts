// Formats or checks .contract files by calling Exact's compiled `contract`
// binary directly in parallel instead of spawning `exact.mjs` once per file.
//
//   bun tools/contract-fmt.ts [--check] [file...]
import { relative, resolve } from 'node:path';
import { DEMO, ROOT, contractSources } from './exact.ts';
import { ensureExact } from './pin-exact.ts';

type ContractTool = { cmd: string; pre: string[]; env?: Record<string, string | undefined> };

const CONCURRENCY = 12;

async function resolveContractTool(exactDir: string): Promise<Required<ContractTool>> {
  const prev = process.env.EXACT_ROOT;
  process.env.EXACT_ROOT = exactDir;
  try {
    const tools = (await import(resolve(exactDir, 'scripts/tools.mjs'))) as {
      contractTool: (opts: { env: Record<string, string | undefined> }) => ContractTool | null;
    };
    const env = { ...process.env, EXACT: exactDir, EXACT_ROOT: exactDir, OPENUI_TELEMETRY_DISABLED: '1' };
    const tool = tools.contractTool({ env });
    if (!tool) throw new Error('Exact contract compiler is unavailable; run `bun run setup`');
    return { ...tool, env: { ...env, ...tool.env } };
  } finally {
    if (prev === undefined) delete process.env.EXACT_ROOT;
    else process.env.EXACT_ROOT = prev;
  }
}

/** Runs `contract fmt` (or `contract fmt --check`) across `files` with bounded parallelism. */
export async function formatContracts(
  files: string[],
  check: boolean,
  exactDir = ensureExact(),
): Promise<{ ok: boolean; bad: string[]; stderr: string[] }> {
  if (files.length === 0) return { ok: true, bad: [], stderr: [] };
  const tool = await resolveContractTool(exactDir);
  const bad: string[] = [];
  const stderr: string[] = [];
  let cursor = 0;

  const worker = async () => {
    while (cursor < files.length) {
      const file = files[cursor++]!;
      const proc = Bun.spawn([tool.cmd, ...tool.pre, 'fmt', ...(check ? ['--check'] : []), file], {
        cwd: DEMO,
        env: tool.env,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const [code, err] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
      if (code !== 0) {
        bad.push(file);
        if (err.trim()) stderr.push(`${relative(ROOT, file)}: ${err.trim()}`);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker));
  bad.sort();
  return { ok: bad.length === 0, bad, stderr };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const named = args.filter((a) => a !== '--check').map((f) => resolve(process.cwd(), f));
  const files = named.length ? named : contractSources();
  const result = await formatContracts(files, check);
  if (!result.ok) {
    if (check) {
      console.error(
        `not as contract fmt writes them (run \`bun run fix\`): ${result.bad.map((f) => relative(ROOT, f)).join(', ')}`,
      );
    }
    for (const line of result.stderr) console.error(line);
    process.exit(1);
  }
}
