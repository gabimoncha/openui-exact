// Makes the pinned Exact checkout ready: `vendor/exact` at the commit the root
// package.json names, with its packages installed.
//
//   bun tools/pin-exact.ts          reuse or clone, then install
//   bun tools/pin-exact.ts --check  exit 1 unless a checkout at the pin is ready
//
// A linked git worktree reuses the main checkout's `vendor/exact` when it is at
// the pin, so a new worktree clones nothing. Otherwise this clones only the
// pinned commit (shallow and blobless) into this checkout's `vendor/exact`.
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PIN, ROOT, exactCheckout, git, headOf, isSymlink, run } from './exact.ts';

const STAMP = 'node_modules/.openui-exact-install';

function installed(dir: string): boolean {
  const stamp = resolve(dir, STAMP);
  return existsSync(stamp) && readFileSync(stamp, 'utf8') === PIN.commit;
}

function install(dir: string): void {
  if (installed(dir)) return;
  // Exact's own lockfile; its tools expect a hoisted node_modules.
  run([process.execPath, 'install', '--frozen-lockfile', '--linker', 'hoisted'], { cwd: dir });
  writeFileSync(resolve(dir, STAMP), PIN.commit);
}

/**
 * Installs Exact's packages again. Exact's own `setup` runs `bun install`
 * without the hoisted linker, which leaves out packages its web build needs,
 * so call this after it.
 */
export function reinstallExact(dir: string): void {
  rmSync(resolve(dir, STAMP), { force: true });
  install(dir);
}

function clone(dir: string): void {
  mkdirSync(dir, { recursive: true });
  run(['git', 'init', '--quiet', dir]);
  run(['git', '-C', dir, 'remote', 'add', 'origin', PIN.repository]);
  run(['git', '-C', dir, 'fetch', '--quiet', '--depth', '1', '--filter=blob:none', 'origin', PIN.commit]);
  run(['git', '-C', dir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD']);
}

export function ensureExact(): string {
  const found = exactCheckout();
  if (found && headOf(found.dir) === PIN.commit) {
    if (found.shared) {
      const own = resolve(ROOT, 'vendor/exact');
      let hasOwn = false;
      try {
        lstatSync(own);
        hasOwn = true;
      } catch {}
      if (!hasOwn) {
        mkdirSync(dirname(own), { recursive: true });
        symlinkSync(found.dir, own, 'dir');
      }
      console.log(`exact: reusing the main checkout's ${found.dir}`);
    }
    install(found.dir);
    return found.dir;
  }
  const own = resolve(ROOT, 'vendor/exact');
  // Never fetch or checkout through a symlink to the main worktree's vendor/exact:
  // unlink the symlink first so this worktree gets its own checkout at PIN.commit.
  if (isSymlink(own)) rmSync(own, { force: true });
  const head = headOf(own);
  if (head && head !== PIN.commit) {
    if (git(own, 'status', '--porcelain').out !== '')
      throw new Error(
        `${own} is at ${head} with local changes; the pin is ${PIN.commit}. Commit or remove them first.`,
      );
    run(['git', '-C', own, 'fetch', '--quiet', '--depth', '1', '--filter=blob:none', 'origin', PIN.commit]);
    run(['git', '-C', own, 'checkout', '--quiet', '--detach', 'FETCH_HEAD']);
  } else if (!head) {
    if (existsSync(own)) throw new Error(`${own} exists but is not an Exact checkout; remove it and rerun.`);
    clone(own);
  }
  install(own);
  return own;
}

if (import.meta.main) {
  if (process.argv.includes('--check')) {
    const found = exactCheckout();
    const ok = !!found && headOf(found.dir) === PIN.commit && installed(found.dir);
    console.log(ok ? `exact: ready at ${found?.dir}` : `exact: not ready at ${PIN.commit}; run bun run setup:web`);
    process.exit(ok ? 0 : 1);
  }
  const dir = ensureExact();
  console.log(`exact: ${dir} at ${PIN.commit}`);
}
