# Running and driving the demo

## Start

`bun run dev` starts the replay server on port 4350 and Exact's web dev loop, and prints `openui-exact dev ready: <url>` once the page is served (port 8765 unless taken). It refuses to start when port 4350 already answers: another worktree's `dev` holds it. Ctrl-C stops both.

## Drive

Exact's driver reads and taps the app with no `sleep()`. Run it from `apps/demo`. `--url` drives the page the dev loop serves; without it the driver builds and serves its own copy.

```sh
bun exact.mjs agent web --url http://127.0.0.1:8765/ --json \
  "tap demo-stream" \
  'clock until state ui.nodes.3.id == "details" within 15000' \
  "state ui.perf" \
  'clock until state ui.streaming == false within 15000' \
  "state ui.errors" "screenshot /tmp/final.png"
```

- `clock until state <path> == <JSON> within <ms>` waits for a stream state; `state ui.<field>` reads the bridge's snapshot.
- The snapshot is the agent hook: `ui.perf` (chunks, nodeCount, created and retired ids in the last update, timings when the bridge has a clock), `ui.errors` (the spec's error objects, `[]` when clean), `ui.state` (each `$variable` as JSON), `ui.events` (host events from `@ToAssistant`, `@OpenUrl`, custom actions).
- Every OpenUI node's `testId` is `<message>:<component id>`: the statement name, or `name.n` for the nth inline call in statement `name`. The demo's message is `demo-<run>`, so the first stream's Save button is `demo-1:save`.

## Test

`app.test.contract` replaces the server with `answer stream` events and moves time with `clock +<ms>`, so each chunk lands at a known step. `bun run test` runs it on the web; `bun run test -- macos` on macOS under the heavy lock.

## Native hosts

`bun run setup:macos` or `setup:ios` readies a host. Each native build, simulator run and `verify` goes through `bun run heavy -- <command>`; `bun run heavy -- --status` names the holder. The replay server needs to run for a live native session; `bun run dev -- --mac` starts it with Exact's `dev --mac`.
