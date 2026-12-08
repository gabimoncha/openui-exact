# Running and driving the demo

## Start

`bun run dev` starts the replay server and Exact's web dev loop, and prints `openui-exact dev ready: <url> (replay server on :<port>)` once the page is served. The replay server binds the first free port from 4350 and Exact picks the page's (`EXACT_PORT` names one), so another worktree's `dev` can run beside it; the demo's build reads the replay server's origin from `OPENUI_STREAM_ORIGIN`, which `dev` sets. Ctrl-C stops both.

`dev` holds the heavy lock until the first web build is served, since it can build Exact's Rust tools. The rebuilds on each save after that run without the lock.

## Drive

Exact's driver reads and taps the app with no `sleep()`. Run it from `apps/demo`. `--url` drives the page the dev loop serves; without it the driver builds and serves its own copy.

```sh
bun exact.mjs agent web --url <dev url> --json \
  "tap demo-stream" \
  'clock until state ui.nodes.3.id == "root/details" within 15000' \
  "state ui.perf" \
  'clock until state ui.streaming == false within 15000' \
  "state ui.errors" "screenshot /tmp/final.png"
```

- `clock until state <path> == <JSON> within <ms>` waits for a stream state; `state ui.<field>` reads the bridge's snapshot.
- The snapshot is the agent hook: `ui.perf` (chunks, nodeCount, created and retired ids in the last update, timings when the bridge has a clock), `ui.errors` (the spec's error objects, `[]` when clean), `ui.state` (each `$variable` as JSON), `ui.events` (host events from `@ToAssistant`, `@OpenUrl`, custom actions).
- The `demo-library-fixtures` and `demo-library-default` tabs in the bar pick the library and start its recording (`order`, or `gallery`, which streams every layout and text component and overflows the screen); the message is `demo-<run>` for fixtures and `default-<run>` for default, and `app.ts` picks the bridge by that prefix.
- Every OpenUI node's `testId` is `<message>:<component id>` (the statement name, or `name.n` for the nth inline call in statement `name`) while that id is unique on the page; `docs/agents/architecture.md` says what a repeated one takes. The demo's message is `demo-<run>`, so the first stream's Save button is `demo-1:save`.

## Test

`app.test.contract` replaces the server with `answer stream` events and moves time with `clock +<ms>`, so each chunk lands at a known step. `bun run test` runs it on the web, `bun run test -- macos` on macOS, each under the heavy lock from start to end. The first web run provisions the test browser through Exact's setup, which downloads Playwright's Chromium unless `CHROME` names one; `setup:web` downloads none.

## Editors

- Contract: Exact's VS Code extension (`exact.exact-contract`, in `vendor/exact/editors/vscode`, not on the marketplace) highlights `.contract` files and reads the compiler's `file:line:col [id] message` diagnostics through its `$exact-contract` problem matcher. Install it with the steps in that folder's README; `.vscode/extensions.json` recommends it. With the workspace setting `exactContract.compiler` set to the Contract compiler's path, Format Document runs `contract fmt`. `apps/demo/.vscode/tasks.json` runs `contract build` and `contract fmt` on the open file under the heavy lock. Its TypeScript content mapper (hover, definition, rename in `.contract`) needs `typescript@7.1.0-beta`, which this repo does not install.
- OpenUI Lang: `bun run oui:lint [--library fixtures|default] [--json] <file|glob>` parses `.oui` programs and `.jsonl` recordings offline and prints `file:line:col [openui-<code>] message`, the same form, so the same problem matcher reads it.

## Native hosts

`bun run setup:macos` or `setup:ios` readies a host. Each native build, simulator run and `verify` goes through `bun run heavy -- <command>`; `bun run heavy -- --status` names the holder. The replay server needs to run for a live native session; `bun run dev -- --mac` starts it with Exact's `dev --mac`.
