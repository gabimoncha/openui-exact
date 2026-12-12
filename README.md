# OpenUI for expo/exact

[Try the renderer](https://gabimoncha.github.io/openui-exact/) · [Integration guide](https://gabimoncha.github.io/openui-exact/exact.html) · [Component reference](https://gabimoncha.github.io/openui-exact/components.html)

Open **Airport** and switch from **Taxi** to **Train**. The map changes and the arrival moves from 6:08 pm to 5:50 pm. Choose **View OpenUI Lang** and **Replay** to watch the program arrive in chunks. The playground runs the renderer in your browser with recorded examples. You need no account, API key or local build.

An [OpenUI Lang](https://www.openui.com/docs/openui-lang/syntax) renderer for [Expo Exact](https://github.com/expo/exact). It parses OpenUI Lang while a model streams it and draws the reply as native UI on all five Exact hosts: the DOM on the web, UIKit on iOS and iPadOS, AppKit on macOS, Material 3 on Android, and cells in a terminal (Exact's Rust terminal host).

Expo Exact is not React Native, and openui-exact is not a React Native library. Exact is a separate framework from Expo: apps describe their UI in Contract, a typed language compiled ahead of time, and native Rust hosts draw it. There is no React, no JSX, and no virtual DOM. Logic runs in a TypeScript data module (Hermes on native hosts, the browser on the web). See [Exact's README](https://github.com/expo/exact#readme) and its [Contract guide](https://github.com/expo/exact/blob/main/docs/contract-for-humans.md).

openui-exact follows that split. Its views are Contract components in `packages/openui-exact/components/`, and its parser, evaluator and runtime are a TypeScript bridge over [`@openuidev/lang-core`](https://www.npmjs.com/package/@openuidev/lang-core). The package imports no React and no DOM: `bun run check` fails when the web bundle imports React, the DOM or Node (`tools/check-telemetry.ts`), or when a view writes a literal colour, font size or weight (Exact's `no-tells`).

## Quickstart: the web demo, with no API key

You need [Bun](https://bun.sh) 1.4.2 or later, [rustup](https://rustup.rs), and git. Exact has no packaged release, so setup clones it at a pinned commit and builds its Contract compiler from source. mise is optional: every task is also a `bun run` script.

```sh
git clone https://github.com/gabimoncha/openui-exact.git && cd openui-exact
bun run setup:web   # clones Exact at the pinned commit, installs, builds the Contract compiler
bun run dev         # prints: openui-exact dev ready: http://127.0.0.1:<port>/ (replay server on :4350)
```

Open the URL and pick a scenario. A recorded model reply streams from the local replay server and renders as it arrives.

Timed from a fresh clone in a temp folder on an Apple M5 Pro, with this Mac's `~/.cargo` and `~/.rustup` already warm (the pinned Rust toolchain installed and the crates downloaded):

| Step                            | First run | Second run |
| ------------------------------- | --------- | ---------- |
| `git clone`                     | 5 s       |            |
| `bun run setup:web`             | 295 s     |            |
| `bun run dev` to its ready line | 149 s     | 25 s       |

That is about 7.5 minutes from clone to the first stream. Most of it is a one-time download and build:

- `setup:web` spends 231 s cloning Exact at the pinned commit (a shallow, blobless clone of about 190 MB, so the time follows your network) and 60 s building Exact's Contract compiler in Rust. Bun's packages and openui-exact's own build take about 2 s.
- The first `dev` builds Exact's web tools in Rust (about 80 s), then compiles the demo for the web (67 s).
- Each later `dev` compiles the demo again (24 s) and reuses the Rust build.

Without a warm `~/.cargo`, `setup:web` also installs Exact's pinned Rust toolchain and downloads its crates; Exact publishes no prebuilt tools to skip that.

### Check conformance with Bun alone

The bridge's conformance suite needs only Bun: no Exact clone and no Rust build.

```sh
bun install --frozen-lockfile && bun test packages/conformance/
```

It ends with the pass table under [Conformance](#conformance).

### Build the static docs and playground

After `bun run setup:web`, run `bun run pages:build`. Serve `dist` with a static file server and open `/openui-exact/`. GitHub Pages serves the contents of `dist/openui-exact` at that path. The [playground](docs/playground) uses the same package as the download. It replays one recorded chunk every 80 ms and handles actions locally.

## What to try in the demo

The scenario buttons each start a chat turn that plays a recorded reply. **Dashboard**, **Form**, **Charts**, **Table** and **Edit** are Codex CLI replies in the default library. **Travel** is Intelligent UI's Lisbon example, streamed in small chunks. **Order** is a hand-written program in the spec's fixtures library, and **Gallery** shows every layout and text component.

- **Progressive rendering**: any scenario. Dashboard's recording sends its first KPI card at 0.6 s, the revenue chart at 1.3 s, the product table at 1.8 s, and its last button at 2.6 s, and each draws as it lands.
- **`$state`**: Order. **Pick B** runs `@Set($sel, "b")`, and the card's text reads `$sel`.
- **Filters**: Table. Its tabs filter the tickets by status.
- **Form validation and `@ToAssistant`**: Form. Submit with a required field empty and the form shows its errors and sends nothing. Fill it in and the send shows under the reply.
- **Charts**: Charts. Line, donut and scatter charts drawn in Exact's SVG, which draw while their data is still partial. Dashboard adds a bar chart.
- **Tables**: Table and Dashboard.
- **The edit-patch merge**: Edit, or the Dashboard's weekday button. The patch streams while the old page stays, then merges into it and scrolls to what it added.
- **The perf overlay**: the speedometer button at the top (**Performance metrics**) shows chunks, nodes, the views created and retired, and the parse, evaluate and flatten p50 and p95 per update.

### Live mode (optional)

To ask a model yourself, give the replay server a key for an OpenAI-compatible API. It reads the first one set:

| Key                                   | Model (default)                              | URL (default)                                   |
| ------------------------------------- | -------------------------------------------- | ----------------------------------------------- |
| `AI_GATEWAY_API_KEY`                  | `AI_GATEWAY_MODEL` (`google/gemini-3-flash`) | Vercel AI Gateway                               |
| `OPENUI_API_KEY`                      | `OPENUI_MODEL` (`gpt-5-mini`)                | `OPENUI_BASE_URL` (`https://api.openai.com/v1`) |
| `OPENAI_API_KEY` with `OPENUI_LIVE=1` | `OPENAI_MODEL` (`gpt-5-mini`)                | `OPENAI_BASE_URL` (`https://api.openai.com/v1`) |

Export the key in your shell and run `bun run dev` (`OPENUI_LIVE=1 bun run dev` for an ambient `OPENAI_API_KEY`), or put it in `.env.local`, as `.env.schema` describes, and start the demo with [varlock](https://varlock.dev): `varlock run -- bun run dev`. The demo then shows a prompt box and a **Live** switch, and the loopback proxy accepts only loopback origins (plus a per-run token under `bun run dev` or standalone `apps/server/server.ts`). In live mode the picker offers only scenarios with a prompt, and **Edit** unlocks once a reply finishes; follow-up turns send the prior OpenUI Lang program and bound field state to your configured provider. [`docs/agents/dev-runtime.md`](docs/agents/dev-runtime.md#live-mode-and-recordings) covers recording new streams.

## Native hosts: iOS, Android and macOS

The first native build takes 10 to 15 minutes. Ask Exact first what the host lacks; it installs no SDK for you:

```sh
bun vendor/exact/scripts/exact.mjs setup --check --platform macos   # or ios, android
```

Then ready the host, run the demo, and run its tests. `setup` and `test` take the host's name; `dev` takes Exact's flag:

| Host          | Ready it                | Run the demo               | Test it                   |
| ------------- | ----------------------- | -------------------------- | ------------------------- |
| macOS         | `bun run setup:macos`   | `bun run dev -- --mac`     | `bun run test -- macos`   |
| iOS simulator | `bun run setup:ios`     | `bun run dev -- --ios`     | `bun run test -- ios`     |
| Android       | `bun run setup:android` | `bun run dev -- --android` | `bun run test -- android` |

`dev` starts the replay server and Exact's native dev loop, which reloads the app in place on each save. `test android` builds and installs the APK first, then drives the device `ANDROID_SERIAL` names, or the one attached.

### Terminal

Exact's terminal host draws the same reply in cells. The terminal demo is a Rust binary that plays one recording as it streams. It runs the bridge in a Bun worker, so it needs Bun on `PATH` when it runs. The first build takes about 2 minutes.

| Host     | Build it                 | Run the demo                                               | Test it                    |
| -------- | ------------------------ | ---------------------------------------------------------- | -------------------------- |
| Terminal | `bun run build:terminal` | `apps/terminal/target/host-dev/openui-terminal /dashboard` | `bun run test -- terminal` |

The recording is the location: `/order` (the default), `/dashboard`, `/form` or `/table`. `--speed 4` plays it four times as fast. Tab moves between controls, Enter presses, and Ctrl-\ quits. `--print` waits for the reply to end and writes it once:

```text
$ openui-terminal /order --print --columns 60
 order · 93 chunks · 14 nodes
 Order 1042

 ╭────────────────────────────────────────────────────────╮
 │ Order                                                  │
 │ Pick one   [ Pick B ]    [ Save ]                      │
 │ a                                                      │
 ╰────────────────────────────────────────────────────────╯

 ╭────────────────────────────────────────────────────────╮
 │ Details                                                │
 │ Items  Total  [Paid]                                   │
 │ 3      42.5                                            │
 │ Item                                               Qty │
 │ ────────────────────────────────────────────────────── │
 │ Tea                                                  2 │
 │ Cups                                                 4 │
 │ Tray                                                 1 │
 ╰────────────────────────────────────────────────────────╯
```

## Use it in your own Exact app

Follow the [Expo Exact renderer guide](docs/exact.md) for interactive drawings, actions and the terminal. The complete app wiring is below.

In your Exact app, install the package from GitHub Pages.

```sh
bun add https://gabimoncha.github.io/openui-exact/openui-exact-0.1.0.tgz
```

To pack it yourself from this checkout instead, run these commands.

```sh
cd packages/openui-exact && bun pm pack         # writes openui-exact-0.1.0.tgz
cd <your app> && bun add <path to>/openui-exact-0.1.0.tgz
```

### Connect your app

In `app.contract`, read the stream, pass the text to the bridge and send control events back to it. The example uses the local replay server from `bun run dev`.

```text
// `kind` types the action's kind, so app.ts sees "press" | "edit" rather than a string.
use OpenUIRenderer, OpenUIView, OpenUIStream, OpenUIAck, kind from "openui-exact"

routes nav
  home "/"

component App
  // The reply as it streams: server-sent events whose data is {"t": "<chunk>"}.
  resource program = openuiStream("http://127.0.0.1:4350/stream?name=dashboard", 1) as shape OpenUIStream
  // The page the bridge draws from the text so far.
  resource ui = openuiView("m1", program.text, program.done, "") as shape OpenUIView
  mutation acted as shape OpenUIAck queue refreshes ui
  action press(id: string)
    send acted = openuiAct("m1", id, kind("press"), "")
  action edit(id: string, value: string)
    send acted = openuiAct("m1", id, kind("edit"), value)
  view
    OpenUIRenderer(ui=ui, press=press, edit=edit)
```

In `app.ts`, create one bridge and expose its sources to Contract.

```ts
import { createOpenUIBridge, defaultLibrary } from 'openui-exact';
import type { Answer, Sources } from './app.contract.d.ts';

export const grants = 'net.fetch http://127.0.0.1:4350';
// Exact refuses a native data-module turn over 100 ms; a long reply on a slow phone may need more.
export const turnBudgets = { openuiView: 400, openuiAct: 400 } as const;

const bridge = createOpenUIBridge({ library: defaultLibrary, now: () => performance.now() });
const sources: Sources = { ...bridge.sources };
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
```

This pair compiles with `bun exact.mjs contract build app.contract` against the packed package.

A resource keeps its last answer while a new request is in flight, so an app that starts a new stream (a new `run`) reads the old one's text until the new one answers. Guard it with `current(program)`, as `apps/demo/app.contract` does: `derive stream = current(program) ? program : OpenUIStream(text="", done=false, chunks=0, error="")`. The URL plays the demo's Dashboard recording from the replay server that `bun run dev` starts; point it at your own server of OpenUI Lang chunks.

`OpenUIRenderer` draws one reply and runs its clock (Timers, refreshing queries). A chat that draws several replies in a `for` uses `OpenUIReply` instead, since Exact refuses a task under a `for`, and runs the clock in its root: every 1000 ms while `ui.ticking`, `edit("", "tick")`; every 100 ms while `ui.loading`, `edit("", "refresh")`. `apps/demo/app.contract` does this.

### Extend the library

To add components, `extendLibrary(defaultLibrary, { id, components: { add: [...] } })` takes lang-core `defineComponent`s or JSON specs, each with an adapter. `apps/demo/app.ts` extends the fixtures library with a `Note` component.

- [docs/components.md](docs/components.md): the components of the default library and the 12 of the spec's fixtures library, with their signatures. The default library is OpenUI's Intelligent UI catalog with every one of its functions and every component but five that need a web view or a web animation (YouTube, HtmlView, Math, Flashcard, Celebration), plus Tabs, Accordion and interactive drawings.
- [docs/prompting.md](docs/prompting.md): the system prompt, and how to check what a model writes.
- `bun run prompt default` prints the default library's system prompt. Bare `bun run prompt` prints the fixtures library's.

## How it works

```mermaid
flowchart LR
  S["Model stream<br/>(SSE text chunks)"] --> P
  subgraph B["Bridge (TypeScript data module)"]
    P["parse<br/>lang-core streaming parser"] --> E["evaluate<br/>$state, @Each, functions"]
    E --> F["flatten<br/>breadth-first UINode rows"]
  end
  F --> T["OpenUIView<br/>typed rows + companion tables"]
  T --> L["Level0 … Level11<br/>Contract views, keyed by node id"]
  L --> H["Exact host<br/>DOM · UIKit · AppKit · Android"]
  L -- "press / edit" --> R["runtime<br/>actions, forms, queries"]
  R --> E
```

Each chunk runs the bridge once. It returns a flat table of nodes, keyed by a stable id, so Exact updates only the views whose rows changed. Contract shapes cannot be recursive, so twelve generated levels each draw one depth of the tree. [`docs/agents/architecture.md`](docs/agents/architecture.md) explains the seams.

## Conformance

`bun test packages/conformance/` runs the [OpenUI Lang 1.0 spec fixtures](https://github.com/thesysdev/openui/tree/main/spec) and the suites of other OpenUI Lang implementations through the bridge. Its pass table on this commit ("listed" is a known failure in `packages/conformance/expected-failures.json`):

| Suite                    | Pass | Listed | Failed |
| ------------------------ | ---- | ------ | ------ |
| `level1`                 | 59   | 0      | 0      |
| `level2`                 | 12   | 0      | 0      |
| `message` (protocol)     | 20   | 0      | 0      |
| `oracle-fixtures`        | 89   | 1      | 0      |
| `oracle-kotlin`          | 29   | 0      | 0      |
| `iui-examples`           | 66   | 0      | 0      |
| `iui-replay`             | 59   | 0      | 0      |
| `iui-prompt`, `iui-spec` | 10   | 0      | 0      |
| `prompt`                 | 9    | 0      | 0      |
| `sse`                    | 32   | 0      | 0      |
| `wenod-spec_1_1`         | 12   | 0      | 0      |
| `wenod-hostile`          | 8    | 0      | 0      |
| Total                    | 405  | 1      | 0      |

- **Level 1 and Level 2**: every program, validation and interaction fixture of `spec/fixtures/1.0`.
- **Differential oracle**: at every chunk boundary of every fixture and recording, the streamed snapshot equals a fresh parse of the same prefix, and the bridge's parse equals lang-core's. One case is a known upstream failure: `oracle-fixtures:evaluation/004-duplicate-later-wins`, where lang-core 1.3.0's streaming parser counts a redefined statement twice (`packages/conformance/expected-failures.json`).
- **Intelligent UI parity**: the upstream examples, function replays and prompts of the library the default library vendors.
- **Kotlin programs**: the 29 programs of thesysdev/openui's Kotlin port, through the oracle.
- **wenod**: the spec 1.1 cases and hostile programs of the `wenod/openui-lang` Rust crate. On a hostile program, the bridge must stop with the guard error that wenod reports.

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

The web host has no live frame reading.

## Known gaps

- At the largest text size, a segmented control's labels do not fit.
- One Timer statement used twice (`root = Col([t, t])`) shares one running state through flatten's repeat memo. Two Timer statements run apart.
- An `@Each` row keeps its old text when its item changes from `null` to `1e309`, or to a value that looks like a `StateRef`: the repeat memo reads both as the same JSON.
- On iOS, a Popover's text is clipped at the largest text size.
- The terminal demo plays one recording per launch: it has no chat, no live mode, and no edit patch. It draws a chart of any kind as text bars, Markdown as plain text, a Select or a RadioGroup as a row of buttons, and a DatePicker as a field for a typed `YYYY-MM-DD` date. An accordion item is always open, and the components it has no view for (Svg, Image, Slider, Timer and others) show their type and label.
- TypeScript/Hermes Android apps in Exact still ship 64-bit (`arm64-v8a`, `x86_64`) Hermes bundles only, so 32-bit-only Android phones and Google TVs cannot install the demo (`INSTALL_FAILED_NO_MATCHING_ABIS`).

## Develop

`bun run check` runs the static checks, `bun run test` the unit and Exact tests, and `bun run test:e2e` the browser journeys. `AGENTS.md` lists every command; `docs/agents/` holds the how-tos for coding agents.
