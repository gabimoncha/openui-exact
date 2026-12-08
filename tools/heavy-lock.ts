// Runs a heavy job (a Rust or native build, a simulator, `exact.mjs verify`)
// while holding one machine-wide lock, so two worktrees never run one at once.
//
//   bun tools/heavy-lock.ts [--no-wait] [--] <command...>
//   bun tools/heavy-lock.ts --status
//
// The lock is a file created exclusively at /tmp/openui-exact-heavy.lock that
// holds the owner's pid, command and folder. A lock whose pid is gone is stale
// and is taken over. A waiting run prints the holder once and retries.
import { closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';

export const LOCK = process.env.OPENUI_EXACT_HEAVY_LOCK ?? '/tmp/openui-exact-heavy.lock';
const RETRY_MS = 2000;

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
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, () => {
      release();
      // A caller with its own handler (dev.ts stops its children) decides when to exit.
      if (process.listenerCount(signal) === 1) process.exit(130);
    });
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
    await acquire(command.join(' '), wait);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(75);
  }
  const proc = Bun.spawn(command, { stdio: ['inherit', 'inherit', 'inherit'] });
  const code = await proc.exited;
  release();
  process.exit(code);
}
