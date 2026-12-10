// Builds apps/terminal's Rust binary with Exact's pinned toolchain under the
// machine-wide heavy lock.
//
//   bun run build:terminal
import { TERMINAL, exactRustChannel } from './exact.ts';
import { runHeld } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const exact = ensureExact();
const channel = exactRustChannel(exact);
const code = await runHeld('cargo build --profile host-dev (terminal)', ['cargo', 'build', '--profile', 'host-dev'], {
  cwd: TERMINAL,
  env: { ...process.env, RUSTUP_TOOLCHAIN: channel },
});
process.exit(code);
