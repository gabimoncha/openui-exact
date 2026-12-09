// Where the pinned Exact checkout lives, and how to reach it.
//
// The root package.json names the commit (`exact.commit`). Each checkout of
// this repo reads Exact from `vendor/exact`; a linked git worktree without its
// own copy reads the main checkout's, as Exact's launcher does.
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export const ROOT = resolve(import.meta.dir, '..');
export const DEMO = resolve(ROOT, 'apps/demo');
/** The demo on Exact's terminal host: a Rust binary of its own, outside the web app's folder. */
export const TERMINAL = resolve(ROOT, 'apps/terminal');
export const PACKAGE = resolve(ROOT, 'packages/openui-exact');

type Pin = { repository: string; commit: string };
export const PIN: Pin = (await Bun.file(resolve(ROOT, 'package.json')).json()).exact;

export function git(cwd: string, ...args: string[]): { ok: boolean; out: string } {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const proc = Bun.spawnSync(['git', ...args], { cwd, env, stderr: 'pipe' });
  return { ok: proc.exitCode === 0, out: proc.stdout.toString().trim() };
}

/** The main worktree of this repo, or null when ROOT is the main worktree. */
export function mainWorktree(): string | null {
  const listed = git(ROOT, 'worktree', 'list', '--porcelain');
  const first = listed.out.split('\n')[0] ?? '';
  if (!listed.ok || !first.startsWith('worktree ')) return null;
  const main = realpathSync(first.slice('worktree '.length));
  return main === realpathSync(ROOT) ? null : main;
}

export const headOf = (dir: string): string | null =>
  existsSync(resolve(dir, 'scripts/exact.mjs')) ? git(dir, 'rev-parse', 'HEAD').out || null : null;

/** The checkout this worktree uses: its own `vendor/exact`, else the main worktree's. */
export function exactCheckout(): { dir: string; shared: boolean } | null {
  const own = resolve(ROOT, 'vendor/exact');
  if (headOf(own)) return { dir: own, shared: false };
  const main = mainWorktree();
  const shared = main ? resolve(main, 'vendor/exact') : null;
  if (shared && headOf(shared)) return { dir: shared, shared: true };
  return null;
}

/** Runs a command, streaming its output, and exits with its code when it fails. */
export function run(cmd: string[], options: { cwd?: string; env?: Record<string, string | undefined> } = {}): void {
  console.log(`$ ${cmd.join(' ')}`);
  const proc = Bun.spawnSync(cmd, {
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, OPENUI_TELEMETRY_DISABLED: '1', ...options.env },
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  if (proc.exitCode !== 0) {
    console.error(`failed (exit ${proc.exitCode}): ${cmd.join(' ')}`);
    process.exit(proc.exitCode ?? 1);
  }
}
