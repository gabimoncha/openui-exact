# openui-exact agent rules

An OpenUI Lang renderer for Expo Exact: `packages/openui-exact` streams OpenUI Lang through a TypeScript bridge (lang-core) into Contract views on every Exact host. `apps/demo` is an Exact app that plays recorded streams from `apps/server`. Exact is pinned by commit in `package.json` (`exact.commit`) and lives in the gitignored `vendor/exact`.

## Rules

- In a new worktree, run `mise run setup` (or `bun run setup:web`) before tests. A linked worktree reuses the main checkout's `vendor/exact`.
- Run a Rust build, a native build, a simulator, or `exact.mjs verify` only through `bun run heavy -- <command>`: one heavy job per machine.
- Change a shape in `packages/openui-exact/shapes.contract` and its twin in `src/schema.ts` together, adding fields only at a shape's end.
- `levels.contract` is generated: run `bun run gen` after adding a component; regenerate it on rebase, never merge it by hand.
- Exact's tests drive deterministically with `answer stream` and `clock`; a test waits on a clock step, never on `sleep()`.
- `fixtures/spec/1.0` is vendored byte for byte from thesysdev/openui (`UPSTREAM`); refresh it whole.
- Write every PR body from `.github/pull_request_template.md`.

## Commands

| Command           | Use                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `mise run setup`  | Install packages, ready the pinned Exact, build the package, ready the web host.                      |
| `mise run check`  | Lint, format, generated levels, Contract build, type checks, no-tells. Run it before you report done. |
| `mise run test`   | `bun test`, then the demo's Exact tests on the web (`-- macos` for macOS).                            |
| `mise run dev`    | Serve the demo on the web with the replay server.                                                     |
| `mise run prompt` | Print a library's system prompt.                                                                      |

Each task has a `bun run` twin with the same name, for a clone without mise.

## Read before you work

- Adding a component, a library, or a bridge or runtime feature: `docs/agents/architecture.md`.
- Running, driving, or measuring the demo on a host: `docs/agents/dev-runtime.md`.

## Project map

- `packages/openui-exact/`: the library. `src/bridge` (parse, evaluate, flatten), `src/runtime` (state, fields, actions), `src/library` (specs, adapters, `extendLibrary`, prompts); `components/<group>/` (Contract views), `levels.contract` (generated), `renderer.contract` (`OpenUIRenderer`).
- `apps/demo/`: the Exact demo app; its seed points at `../../vendor/exact`.
- `apps/server/`: Bun SSE replay of `fixtures/streams/*.jsonl`.
- `tools/`: setup, pin, heavy lock, level generator, check and test runners.
