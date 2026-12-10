# Checks, hooks and end-to-end tests

The repo has no CI. Three local commands are the gates, and git hooks run the fast part on each commit. They share the heavy lock, so run them one after another.

| Command               | What it proves                                                                                                                                                                                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run check`       | Full static gate (`tools/check.ts`, each step named in its header): generated files, `poly`, `contract-fmt`, `fallow`, `spock`, `eval-prompt`, `no-tells`, `pack`, `size`, Clippy, `tsc`. Use `--only a,b` to run a subset. `bun run check:fast` skips Rust, web-build, and pack (~2.5 s).                     |
| `bun run test`        | `bun test` (2 parallel workers across `packages/` and `apps/server/`), then the demo's Contract tests on an Exact host (`-- macos`, `-- ios`, `-- android`, `-- terminal`; `--only-host` skips Bun and accepts optional test file filters). `bun run test:fast` skips the two heavy conformance suites (~4 s). |
| `bun run test:e2e`    | The demo's user journeys in a real browser with e2e (`e2e.config.ts`, `apps/demo/e2e/`). e2e starts `bun run dev` on a free port and stops it when the run ends.                                                                                                                                               |
| `bun run specs`       | Exhaustively model-checks `specs/*.spock` with `leostera/spock` (`bridge_lifecycle.spock` and `terminal_worker.spock`).                                                                                                                                                                                        |
| `bun run eval:prompt` | Offline check of all four generated system prompts (budgets, documented components, fences, cut components) and all nine recordings.                                                                                                                                                                           |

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

The journeys use locators only (`screen.getByTestId`, `screen.getByRole`, `expect`), so they call no model and need no key; `agent.*` steps call a model on every run. Locate by the `testId` the Contract sets, so the same journey can run on iOS and Android with `@e2e-dev/mobile` later. `E2E_TELEMETRY_DISABLED=1` (mise and `test:e2e`) keeps e2e's telemetry off. The dev server's output goes to `.e2e/logs/dev.log`.
