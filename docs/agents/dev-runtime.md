# Running and driving the demo

## Start

`bun run dev` starts the replay server and Exact's web dev loop, and prints `openui-exact dev ready: <url> (replay server on :<port>)` once the page is served. The replay server binds the first free port from 4350 and Exact picks the page's (`EXACT_PORT` names one), so another worktree's `dev` can run beside it; the demo's build reads the replay server's origin from `OPENUI_STREAM_ORIGIN`, which `dev` sets. Ctrl-C stops both.

`dev` holds the heavy lock until the first web build is served, since it can build Exact's Rust tools. After that, `tools/dev.ts` watches `packages/openui-exact/src/`, rebuilds `dist/index.js`, and bumps `apps/demo/app.ts` mtime so Exact reloads in place without a restart.

## Drive

Exact's driver reads and taps the app with no `sleep()`. It drives a headless Chrome: `bun run setup:web --browser` downloads Playwright's Chromium, or `CHROME` names a Chrome or Chromium binary. Run it from `apps/demo`. `--url` drives the page the dev loop serves; without it the driver builds and serves its own copy. `bun run agent:smoke` runs these steps and checks each reply.

```sh
bun exact.mjs agent web --url <dev url> --json \
  "tap demo-stream" \
  'clock until state ui.nodes.3.id == "root/details" within 15000' \
  "state ui.streaming" \
  'clock until state ui.streaming == false within 15000' \
  "tree" "perf" "state ui.perf" "state ui.errors" "screenshot /tmp/final.png"
```

With `--json`, the driver prints one JSON reply per op, in order, and exits 1 when an op fails, such as a `clock until` that runs out. On the Order recording these read:

```text
{"at":[59.671875,182.59375],"tapped":25,"target":"demo-stream",…}
{"clock":0,"real":2382,"until":"met","value":"root/details"}
true
{"clock":0,"real":1439,"until":"met","value":false}
{"generation":1,…,"nodes":[{"id":1,"type":"View","depth":0,"props":{"testId":"demo",…},"children":[2]},…]}
{"target":null,…,"sites":[{"site":0,"instances":1,"live":1,"created":1,"retired":0,…},…]}
{"chunks":93,"nodeCount":14,"created":0,"retired":0,"parseMs":0,"evalMs":0,"flattenMs":0}
[]
{…,"screenshot":"/tmp/final.png","w":420,"h":900}
```

- `clock until state <path> == <JSON> within <ms>` waits for a stream state on real time while Exact's clock stays frozen; `state <path>` reads one value of the app's state.
- `tree` is the drawn view tree. Each OpenUI node's view carries its `testId` in `props`.
- `perf` is Exact's count of views: for each view site, the views created, retired and live, and the list rows built and retired. `state ui.perf` is the bridge's count: `chunks`, `nodeCount`, the node ids `created` and `retired` by the last update, and timings, which read 0 under the driver's frozen clock. The bridge's `retired` is 0 at a recording's end; Exact's `retired` counts the leaf views whose branch changed while the reply streamed.
- `screenshot <file>` writes a PNG of the page.
- The snapshot is the agent hook: `ui.perf` (chunks, nodeCount, created and retired ids in the last update, timings when the bridge has a clock), `ui.errors` (the spec's error objects, `[]` when clean), `ui.state` (each `$variable` as JSON), `ui.events` (host events from `@ToAssistant`, `@OpenUrl`, custom actions).
- The demo is a chat of turns. The scenario radios each start a turn: `demo-scenario-<name>` plays a Codex CLI recording of the default library (`dashboard`, `form`, `charts`, `table`, `travel`, and `edit-patch`, which plays the dashboard, then its patch); `demo-library-fixtures` plays `order` (fixtures library) and `demo-library-default` plays `gallery` (every layout and text component; it overflows the screen). `demo-stream` plays the picked one again. The message is `demo-<run>` for `order` and `default-<run>` for the rest, and `app.ts` picks the bridge by that prefix. The current turn keeps `demo-status` and `demo-event-<n>`; an earlier one's are `<message>:status` and `<message>:event-<n>`, and each turn's user words are `<message>:prompt`.
- `demo-status` reads `<n> chunks, <n> nodes`, then `, done` after the stream's `end` event, or `, interrupted` when the connection closes before it; an interrupted reply stays disabled.
- A send to the assistant (`@ToAssistant`) in the dashboard, or any reply in live mode, starts the next turn 400 ms later as an edit patch over that reply. While the patch streams, `ui` is the edited reply's snapshot (its testIds keep the edited message), and the turn above shows only its status, ending `· edited below`.
- `demo-speed-0.5|1|2` sets the replay speed, for video capture; `demo-perf-toggle` shows the perf overlay (`demo-perf`, `demo-perf-timing`): parse + eval + flatten p50/p95 ms in a browser, "n/a (virtual clock)" under Exact's driver and on native hosts, where the clock is frozen.

## Live mode and recordings

- Live mode: set `AI_GATEWAY_API_KEY` (Vercel AI Gateway), `OPENUI_API_KEY` (OpenAI-compatible API via `OPENUI_BASE_URL`), or `OPENAI_API_KEY` with `OPENUI_LIVE=1` (direct OpenAI; ambient `OPENAI_API_KEY` alone stays off) in `.env.local` per `.env.schema`, and start `varlock run -- bun run dev`. `apps/server` restricts CORS to loopback origins and protects `POST /live` with a per-run `x-openui-token` (`OPENUI_LIVE_TOKEN`, auto-generated when omitted). When live mode is active, `GET /live` returns `available: true`, the demo shows `demo-mode-live` and the prompt box (`demo-prompt`, `demo-send`), and `POST /live` streams the model's reply (`apps/server/live.ts`). A refusal ends the stream with a fixed safe `error` event, which `demo-status` shows, and stderr logs only the HTTP status or error name. Without a key the demo shows no live control.
- `bun tools/record-stream.ts [--model <m>] [<scenario> …]` records the scenarios again with `codex exec --json` on the user's Codex subscription, rewriting `fixtures/streams/<name>.jsonl`, and exits 1 when a recording fails `oui:lint`. `bun run oui:lint` lints a recording with a header `base` (an edit patch) as its base recording's program plus the patch.
- Every OpenUI node's `testId` is `<message>:<component id>` (the statement name, or `name.n` for the nth inline call in statement `name`) while that id is unique on the page; `docs/agents/architecture.md` says what a repeated one takes. The demo's message is `demo-<run>`, so the first stream's Save button is `demo-1:save`.

## Test

`app.test.contract` replaces the server with `answer stream` events and moves time with `clock +<ms>`, so each chunk lands at a known step. `bun run test` runs it, and the suites in `apps/demo/tests/`, on the web; `bun run test -- macos`, `-- ios` or `-- android` runs them on that host. Each run holds the heavy lock from start to end. The first web run provisions the test browser through Exact's setup, which downloads Playwright's Chromium unless `CHROME` names one; `setup:web` downloads none.

## Editors

- Contract: Exact's VS Code extension (`exact.exact-contract`, in `vendor/exact/editors/vscode`, not on the marketplace) highlights `.contract` files and reads the compiler's `file:line:col [id] message` diagnostics through its `$exact-contract` problem matcher. Install it with the steps in that folder's README; `.vscode/extensions.json` recommends it. With the workspace setting `exactContract.compiler` set to the Contract compiler's path, Format Document runs `contract fmt`. `apps/demo/.vscode/tasks.json` runs `contract build` and `contract fmt` on the open file under the heavy lock. Errors, hover, definition and rename in the demo's `.contract` files come from Exact's content mapper (`vendor/exact/editors/content-mapper`) through TypeScript 7.1's language server: the `typescript-beta` package (the `beta` tag), which `.vscode/settings.json` names as the editor's TypeScript, `contentMappers` in `tsconfig.json`, and the `node_modules/@exact/contract-content-mapper` link that setup writes. It needs the `TypeScriptTeam.native-preview` extension; VS Code asks once whether to use the workspace TypeScript and to run the mapper. `check`'s `tsc` stays the pinned `typescript` 7.0, which ignores the mapper. The package's own Contract files have no app above them, so the mapper reports false `contract-use-path` errors in them.
- OpenUI Lang: `bun run oui:lint [--library fixtures|default] [--json] <file|glob>` parses `.oui` programs and `.jsonl` recordings offline and prints `file:line:col [openui-<code>] message`, the same form, so the same problem matcher reads it.

## Native hosts

`bun vendor/exact/scripts/exact.mjs setup --check --platform <macos|ios|android>` names what a host lacks; Exact installs no SDK. `bun run setup:macos`, `setup:ios` or `setup:android` readies a host. Each native build, simulator run and `verify` goes through `bun run heavy -- <command>`; `bun run heavy -- --status` names the holder.

`bun run dev -- --mac`, `-- --ios` or `-- --android` starts the replay server with Exact's `dev --<flag>`, which builds the app, runs it, and reloads it on each save. It holds the heavy lock until it stops. `setup` and `test` take the host's name (`macos`, `ios`, `android`); `dev` takes Exact's flag.

## Terminal host

The terminal demo plays one recording, with no server and no live mode. `apps/terminal/` is a Rust binary over Exact's terminal host: `build.rs` compiles its `terminal.contract` into it, and its data source spawns `bun worker.ts <recording> <speed>`, which runs the bridge and writes one `OpenUIView` JSON per line; an action goes back as one `{ id, kind, value }` line on its stdin. The binary needs Bun on `PATH` (or `BUN`) at run time and reads `worker.ts` from its source folder.

- Build: `bun run build:terminal` (runs `cargo build --profile host-dev` under the heavy lock with Exact's pinned `RUSTUP_TOOLCHAIN` from `vendor/exact/rust-toolchain.toml`). Rebuild after a change to a Contract file; `worker.ts` and the bridge need none.
- Run: `apps/terminal/target/host-dev/openui-terminal /dashboard` (`--scenario <name>`, `--speed 4`, `--list`, `--help`; `order` by default). Tab moves, Enter presses, Page Down or wheel scrolls, Ctrl-\ quits.
- Drive: `… /order --size 100x40 --drive until nodes key Tab key Enter until "│ b " print`. The status line reads `<name> · streaming · …` until the stream ends, then `<name> · <n> chunks · <n> nodes`: wait on `until nodes` before a key or a tap, since controls stay disabled while the reply streams. `tree` lists each node's testId; `layout` and `node <id>` read the kernel's.
- Print: `--print` and `--json` wait for the end of the stream (the root is `aria-busy` while it streams) and exit 0. A missing or flag-like value of `--scenario` or `--speed`, or a speed that is not a decimal number above 0, exits 2 before the app starts. When the worker cannot start, stops, emits corrupt JSON, or takes no more actions, the screen shows why as a `runtime error`, and the binary exits 1.
- `bun run test -- terminal --only-host` runs the Rust worker and CLI tests, builds the binary under the heavy lock and runs `apps/terminal/checks.ts`, including 100-column golden frames in `apps/terminal/snapshots/`. The [Spock model](../../specs/README.md) checks the bounded `Phase` transitions that the worker tests exercise.
- Views: the terminal levels are `packages/openui-exact/terminal-levels.contract`, generated from `components/terminal/` (`Term<Library><Type>View`, or `TermUnknown`). Give a text's weight as a literal on its own text, never as an expression: Exact's terminal host keeps painting a text's old words after a same-width change when its `font-weight` is bound.
