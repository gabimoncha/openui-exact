# openui-exact

An [OpenUI Lang](https://www.openui.com/docs/openui-lang/syntax) renderer for [Expo Exact](https://github.com/expo/exact). It renders streamed OpenUI Lang as native UI on every Exact host.

## Quickstart (web, no API key)

Needs [Bun](https://bun.sh) 1.4.2 or later and [rustup](https://rustup.rs) (Exact builds its Contract compiler from source).

```sh
git clone https://github.com/gabimoncha/openui-exact.git && cd openui-exact
bun run setup:web   # clones Exact at the pinned commit, installs, builds
bun run dev         # prints: openui-exact dev ready: http://127.0.0.1:8765/
```

Open the URL and press Stream: a recorded reply renders as it arrives.

`bun run test` runs the tests (first `bun run setup:web --browser` for the test browser), `bun run check` the static checks, and `bun run prompt` prints the system prompt for the fixtures library.

## Performance

Measured on an Apple M5 Pro at Exact `4c5908c`. Each row names its build.

The bridge's cost per chunk (parse, evaluate and flatten) on the 10 KB `@Each` dashboard of `packages/openui-exact/bench/flatten.ts`, streamed in 16-character chunks:

| Engine                                    | Build                                                 | p50     | p95     | Max     |
| ----------------------------------------- | ----------------------------------------------------- | ------- | ------- | ------- |
| Bun (JavaScriptCore JIT), `bun run bench` | release                                               | 0.26 ms | 0.52 ms |         |
| Hermes, the VM of Exact's native hosts    | release, timed outside the VM around `Module::answer` | 4.2 ms  | 7.7 ms  | 12.2 ms |

On release Hermes that is parse 2.0 ms, evaluate 0.6 ms and flatten 1.3 ms at p50. An `@Each` row whose item and template are unchanged since the last chunk is not evaluated again. Exact refuses a native data-module turn over 100 ms; the demo raises `openuiView` and `openuiAct` to 400 ms (`turnBudgets` in `apps/demo/app.ts`) for slower phones. The bridge draws nothing for a page that expands to more than 50,000 elements, and, in a program with two or more `@Each`s, which can nest, it stops evaluating after 3,000 component calls: the hostile fan-out of `apps/demo/tests/w7-hostile.test.contract` stops in 42 ms of release Hermes.

What streaming each recording rebuilds, from `agent web perf` read before and after the stream (development build):

| Recording   | Chunks | Views created | Views retired | List rows retired |
| ----------- | ------ | ------------- | ------------- | ----------------- |
| `order`     | 93     | 54            | 3             | 0                 |
| `gallery`   | 110    | 213           | 5             | 0                 |
| `dashboard` | 85     | 124           | 5             | 0                 |
| `form`      | 42     | 30            | 1             | 0                 |
| `charts`    | 71     | 149           | 13            | 0                 |
| `table`     | 81     | 151           | 13            | 0                 |

A retired view is a leaf whose branch changes when a later argument arrives: a `Tag` tone, a chart's "No data yet" placeholder, a table cell's kind. A Select keys its options by place, so an option whose value is still streaming keeps its view. The bridge retires no node: `ui.perf.retired` reads 0 at each recording's end, and `tests/w5-data-drawing.test.contract` checks it at every chunk.

The iOS feel probe (`vendor/exact/host/apple/feel/probe.mjs`) on `bun apps/demo/exact.mjs ios --release`, iPhone simulator:

| Step                                 | Main thread          | Late frames                         | Their time                     |
| ------------------------------------ | -------------------- | ----------------------------------- | ------------------------------ |
| Tap Gallery, which starts its stream | 301 ms busy in 2.2 s | 3, longest 57 ms                    | Exact host 42 ms (UIKit 18 ms) |
| Tap Dashboard                        | 289 ms busy in 2.2 s | 4, longest 56 ms                    | Exact host 45 ms (UIKit 23 ms) |
| Scroll the streamed gallery          | p95 4.1 ms a frame   | hitch ratio 0.9 ms/s, longest 33 ms | 19 of 19 checks ok             |

`agent <host> "perf frames live 3000"` reads no frames while a reply streams on iOS, Android and macOS: Exact's display link runs only for animation, and a streamed update requests none. The web host has no live frame reading.
