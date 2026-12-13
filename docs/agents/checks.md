# Checks, hooks and end-to-end tests

Run local checks one at a time. The pre-push hook runs `bun run check`. The [desktop workflow](../../.github/workflows/desktop.yml) runs only when started manually.

| Command                                | What it checks                                                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run check`                        | Generated files, types, lint, formatting, dead code, Spock, prompts, recordings, Contract builds, Clippy, size and the package a consumer installs. Use `--only tsc,fallow` for a subset. |
| `bun run test`                         | Bun unit, integration and conformance tests, then Exact on web. For a single host use `bun run test -- web --only-host tests/motion.test.contract`.                                       |
| `bun run test -- terminal --only-host` | Rust worker and CLI tests, then the headless terminal binary with a Bun worker.                                                                                                           |
| `bun run test:e2e`                     | Real browser journeys against a temporary web build. A running dev loop can stay open.                                                                                                    |
| `bun run specs`                        | [Bounded concurrency models](../../specs/README.md) and negative controls that must find the expected counterexamples.                                                                    |
| `bun run eval:prompt`                  | Prompt budgets, documented components, fences, excluded components and every recorded stream.                                                                                             |

For a shorter cycle, `bun run check:fast` skips native compilation, the web build and packing. `bun run test:fast` skips the character-by-character conformance files and the Exact host.

`bun run agent:smoke` (`tools/agent-smoke.ts`) proves that `dev-runtime.md` works for an agent on the web host. It starts `bun run dev`, plays the Order recording with `agent web --json`, waits with `clock until` for a mid-stream state and for the stream's end, and reads `tree`, `perf`, `state ui.perf` and `state ui.errors`, and a screenshot. It fails on a failed op, an error in `ui.errors`, a non-zero `ui.perf.retired`, a missing streamed testId, or an empty screenshot, and stops `dev` either way. It needs the test browser: `bun run setup:web --browser`, or `CHROME`. When you change a step of `dev-runtime.md`'s Drive section, change the smoke with it.

## Tools

- polylint (`poly`, a repo devDependency) lints and formats every file but Contract. `poly.toml` holds the excluded paths; `.oxlintrc.json` (the JS/TS rules) and `.oxfmtrc.json` (the format) are poly's config for its oxc engine. `poly lint` fails on errors only: keep a rule you enforce at `error` in `.oxlintrc.json`. The quality, ast-grep and Markdown findings are warnings.
- `poly fmt` checks; `poly fmt --fix` writes. `tools/gen-util.ts` formats generated files through `poly fmt --fix`, so `gen` output passes `poly fmt`.
- Contract stays on Exact's tools: `tools/contract-fmt.ts` (invokes Exact's compiled `contract` binary in parallel), `contract build`, and `no-tells`. `cargo-terminal` runs `cargo clippy --profile host-dev` under the heavy lock with Exact's pinned toolchain.
- `fallow` (`.fallowrc.json`) checks dead files and unused exports across the workspace; `spock` checks `specs/*.spock`.
- TypeScript 7's `tsc` (`typescript`, the version Exact pins) type-checks `tsconfig.json` (including `apps/demo/frames/*.fixture.mts` and `apps/demo/tools/seam-types.ts`) and emits the package's declarations from `packages/openui-exact/tsconfig.build.json` (Hermes-safe lib without `WebWorker`). `.oxlintrc.json` also bans `structuredClone`, `window`, and `document` in `packages/openui-exact/src/**`. `apps/demo/app.ts` is checked by `contract build`.
- poly downloads its signed engine components into the user cache on first use; setup syncs them with `poly components sync`. poly also has an MCP server (`poly mcp`); the repo does not configure it.

## Git hooks

`bun run setup` runs `poly hooks install`, which writes git shims that call `poly` from `PATH`. mise puts `node_modules/.bin` on `PATH`; without mise, add it yourself. The hooks are `poly.toml` `[hooks]`:

- `pre-commit`: `poly lint`, `poly fmt` (check), `file_safety`, `contract fmt --check` on staged `.contract` files, and a trailing-whitespace and final-newline check on the files poly does not format. They read a snapshot of the staged files, not the worktree.
- `commit-msg`: a Conventional Commits subject.
- `pre-push`: `bun run check`.

Run a stage by hand with `poly hooks run pre-commit`. After an edit to `[hooks]`, run `poly trust`: until then the hooks refuse to run.

## End-to-end tests

Run a single journey with `bun run test:e2e -- drawing --grep Airport`. The runner starts the replay server with live mode disabled and serves the demo on a separate loopback port. It needs no model key. The server logs go to `.e2e/logs/dev.log`.

Check `.e2e/results/` for the PNGs captured by the [drawing journeys](../../apps/demo/e2e/drawing.e2e.ts). Orbit measures how much of the meter is painted for the radio. Airport uses the shipped MapLibre worker with a local blank style so network tiles and street labels cannot affect the route check. It measures the orange and blue lines, selects a marker and checks zoom and Fit. Race measures the positions of both cars while playing, paused and after a strategy change. Festival uses Tab, Enter and Space to resolve a clash.

Use `screen.getByTestId` or `screen.getByRole` for interactions. Wait for the visible result with `expect` or `expect.poll`. Reserve browser-specific checks for rendering details the accessibility tree cannot express.
