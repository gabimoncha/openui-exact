// Runs a heavy job (a Rust or native build, a simulator, `exact.mjs verify`)
// while holding one machine-wide lock, so two worktrees never run one at once.
//
//   bun tools/heavy-lock.ts [--no-wait] [--] <command...>
//   bun tools/heavy-lock.ts --status
//
// The lock is a file created exclusively in /tmp (the temp directory on Windows) that
// holds the owner's pid, command and folder. A lock whose pid is gone is stale
// and is taken over. A waiting run prints the holder once and retries. Ctrl-C
// goes to the command's whole process group, and the lock goes back once the
// command has exited.
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';

const osSignals = constants.signals as Record<string, number>;

const windows = process.platform === 'win32';
export const LOCK = process.env.OPENUI_EXACT_HEAVY_LOCK ?? join(windows ? tmpdir() : '/tmp', 'openui-exact-heavy.lock');
const RETRY_MS = 250;

type Holder = { pid: number; command: string; cwd: string; since: string };

function holder(): Holder | null {
  try {
    return JSON.parse(readFileSync(LOCK, 'utf8')) as Holder;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function tryTake(command: string): boolean {
  try {
    const fd = openSync(LOCK, 'wx');
    const me: Holder = { pid: process.pid, command, cwd: process.cwd(), since: new Date().toISOString() };
    writeSync(fd, JSON.stringify(me));
    closeSync(fd);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const held = holder();
    if (held && alive(held.pid)) return false;
    // Stale: its owner exited without releasing it, or it is half written.
    rmSync(LOCK, { force: true });
    return tryTake(command);
  }
}

/** Gives the lock back, when this process holds it. */
export function release(): void {
  if (holder()?.pid === process.pid) rmSync(LOCK, { force: true });
}

let cleanup = false;

/** Waits for the lock and returns once it is held; the lock goes back on exit at the latest. */
export async function acquire(command: string, wait = true): Promise<void> {
  if (holder()?.pid === process.pid) return;
  let told = false;
  while (!tryTake(command)) {
    const held = holder();
    if (!wait) throw new Error(`heavy lock held by pid ${held?.pid}: ${held?.command} (in ${held?.cwd})`);
    if (!told)
      console.error(
        `heavy lock: waiting for pid ${held?.pid}: ${held?.command} (in ${held?.cwd}, since ${held?.since})`,
      );
    told = true;
    await Bun.sleep(RETRY_MS);
  }
  if (cleanup) return;
  cleanup = true;
  process.on('exit', release);
  for (const signal of SIGNALS)
    process.on(signal, () => {
      // A caller with its own handler (runHeld, dev.ts) stops its children first,
      // then releases; the lock stays held until they have exited.
      if (process.listenerCount(signal) > 1) return;
      release();
      process.exit(130);
    });
}

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** A child in its own process group, so a signal reaches everything it started. */
export type Held = { pid: number; exited: Promise<number>; stop(signal?: NodeJS.Signals): Promise<number> };

export function spawnGroup(
  command: string[],
  options: { cwd?: string; env?: Record<string, string | undefined>; stdout?: 'inherit' | 'pipe' } = {},
): Held & { stdout: NodeJS.ReadableStream | null } {
  const child = spawn(command[0]!, command.slice(1), {
    cwd: options.cwd,
    env: options.env ?? process.env,
    // Its own group is not the terminal's foreground group, so it reads no terminal input.
    stdio: ['ignore', options.stdout ?? 'inherit', 'inherit'],
    detached: !windows,
  });
  const exited = new Promise<number>((done) =>
    child.on('exit', (code, signal) => done(code ?? (signal ? 128 + (osSignals[signal] ?? 0) : 1))),
  );
  const pid = child.pid ?? -1;
  return {
    pid,
    exited,
    stdout: child.stdout,
    stop(signal = 'SIGTERM') {
      try {
        if (windows) child.kill(signal);
        else process.kill(-pid, signal);
      } catch {}
      return exited;
    },
  };
}

/**
 * Runs `command` while holding the lock. A signal goes to the command's whole
 * process group; the lock goes back only after the command has exited.
 */
export async function runHeld(
  label: string,
  command: string[],
  options: { cwd?: string; env?: Record<string, string | undefined>; wait?: boolean } = {},
): Promise<number> {
  await acquire(label, options.wait ?? true);
  const child = spawnGroup(command, options);
  const forward = (signal: NodeJS.Signals) => void child.stop(signal);
  for (const signal of SIGNALS) process.on(signal, forward);
  const code = await child.exited;
  for (const signal of SIGNALS) process.off(signal, forward);
  release();
  return code;
}

/** Runs `fn` while holding the lock, then gives it back. */
export async function withLock<T>(command: string, fn: () => T | Promise<T>): Promise<T> {
  await acquire(command);
  try {
    return await fn();
  } finally {
    release();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === '--status') {
    const held = holder();
    console.log(held && alive(held.pid) ? JSON.stringify(held) : 'free');
    process.exit(0);
  }
  const wait = args[0] !== '--no-wait';
  const command = args.slice(wait ? 0 : 1).filter((arg, i) => !(i === 0 && arg === '--'));
  if (command.length === 0) {
    console.error('usage: bun tools/heavy-lock.ts [--no-wait] [--] <command...> | --status');
    process.exit(2);
  }
  try {
    process.exit(await runHeld(command.join(' '), command, { wait }));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(75);
  }
}
