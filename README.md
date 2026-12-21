# OpenUI for expo/exact

`openui-exact` turns [OpenUI Lang](https://www.openui.com/docs/openui-lang/syntax) into interactive views in an [expo/exact](https://github.com/expo/exact) app. The UI appears as the reply streams in. A tap can update the screen without another model call.

[Try the playground](https://gabimoncha.github.io/openui-exact/) · [Integration guide](docs/exact.md) · [Component reference](docs/components.md) · [Prompt guide](docs/prompting.md)

[![Watch the 74-second OpenUI for expo/exact demo on YouTube. One stream renders on the web, iPad, iPhone, Android, Mac and terminal.](docs/demo.webp)](https://youtu.be/kzJoftVHXJM)

## Try it in your browser

[Try Movie Night](https://gabimoncha.github.io/openui-exact/movie-night/). Choose **Take me to space**, tap **B4** and **B5** in the seating plan, then confirm the demo booking. The phone ticket and Apple Watch preview show the same pass in one tab.

The playground replays recorded replies through the real renderer. You need no account, API key or build. Choose **View OpenUI Lang** and **Replay** to watch the source arrive in chunks.

| Example  | Try this                               | What changes                                                                    |
| -------- | -------------------------------------- | ------------------------------------------------------------------------------- |
| Airport  | Choose **Train**, then **Jamaica**     | The arrival moves from 6:08 pm to 5:50 pm. Jamaica shows the AirTrain transfer. |
| Race     | Choose **Pit now**                     | Orange speeds up and takes the projected lead by 0.4 seconds.                   |
| Orbit    | Pick the radio dish and press **+5 W** | The radio gets 30 W and the ship has 15 W spare.                                |
| Festival | Add **Ember**, then remove **Aster**   | A 30-minute clash appears, then clears.                                         |

## Use it in your own Exact app

This package targets Exact's Contract language. React Native apps use a different renderer. We tested with [Exact `37fa099`](https://github.com/expo/exact/commit/37fa099e4671f36d36feae791e67a189c08c5390).

```sh
bun add openui-exact@0.2.1
```

In Exact, import `openui-exact/renderer` in both Contract and TypeScript. Version 0.2 replaces the SVG input to [Map](https://gabimoncha.github.io/openui-exact/exact.html#map) with geographic coordinates. The map uses MapKit on Apple devices and MapLibre on Android and the web.

The [integration guide](docs/exact.md#connect-your-app) has the complete `app.contract` and `app.ts` example. The [prompt guide](docs/prompting.md) shows how to give your model the same 54 components the app renders.

## How it works

The app passes the text received so far to a TypeScript bridge. The bridge parses OpenUI Lang, evaluates expressions and returns a snapshot with stable IDs. Exact's Contract views update the controls that changed. Presses and edits travel back to the bridge.

The demo shows six targets on five hosts. iPhone and iPad share UIKit. The web uses the DOM, macOS uses AppKit, Android uses Canvas with Material styling, and the terminal draws text cells. See the [architecture guide](docs/agents/architecture.md) for the implementation.

## Conformance

**406 of 406 cases passed.** These cases check the TypeScript bridge. They cover parsing, streaming and interactions. They do not measure visual quality or the percentage of the entire language we support.

| What we checked                                                                         | Test suite                        | Passed |
| --------------------------------------------------------------------------------------- | --------------------------------- | -----: |
| [OpenUI 1.0](https://github.com/thesysdev/openui/tree/main/spec) parsing and validation | `level1`                          |     59 |
| Inputs, actions, state and tool calls                                                   | `level2`                          |     12 |
| Finding OpenUI Lang in a model reply                                                    | `message`                         |     20 |
| Streamed output compared with a fresh parse at each step                                | `oracle-fixtures`                 |     90 |
| The same comparison on Kotlin examples                                                  | `oracle-kotlin`                   |     29 |
| OpenUI Intelligent UI examples and function results                                     | `iui-examples`, `iui-replay`      |    125 |
| Intelligent UI prompts and component definitions                                        | `iui-prompt`, `iui-spec`          |     10 |
| System prompt generation                                                                | `prompt`                          |      9 |
| Server-sent events, including split messages                                            | `sse`                             |     32 |
| OpenUI 1.1 examples and invalid inputs from the Rust implementation                     | `wenod-spec_1_1`, `wenod-hostile` |     20 |

Run this in a clone with [Bun](https://bun.sh). The check takes about a minute and needs no Rust build. Bun's total also includes integration tests and checks on the fixtures themselves.

```sh
bun install --frozen-lockfile
bun test packages/conformance/
```

**What changed in 0.1.1.** If the model defines `t` twice, the second value wins. OpenUI fixed the value in [openui#1127](https://github.com/thesysdev/openui/issues/1127). Its 1.3.0 streaming parser still counts both definitions. Our bridge now uses the batch parser when the reply ends, so it counts each name once. The [duplicate definition case](fixtures/spec/1.0/evaluation/004-duplicate-later-wins/input.oui) passes without an exception.

## Run the demo locally

You need [Bun](https://bun.sh) 1.4.2 or later, [rustup](https://rustup.rs), and git. Exact has no packaged release, so setup clones it at a pinned commit and builds its Contract compiler from source. mise is optional: every task is also a `bun run` script.

```sh
git clone https://github.com/gabimoncha/openui-exact.git && cd openui-exact
bun run setup:web   # clones Exact at the pinned commit, installs, builds the Contract compiler
bun run dev         # prints: openui-exact dev ready: http://127.0.0.1:<port>/ (replay server on :4350)
```

Open the URL and pick a scenario. A recorded model reply streams from the local replay server and renders as it arrives.

<details>
<summary>First build time and prerequisites</summary>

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

</details>

### Exact 3 and Ibex preview

[Run the experimental renderer](apps/ibex/README.md) to stream a reply into a native app, try a new OpenUI Lang program without rebuilding, or produce a local integration package. The published package and playground still use Exact 2.

### Movie Night on TV, phone and Watch

The [browser preview](https://gabimoncha.github.io/openui-exact/movie-night/) runs in one tab. To try the handoff between devices, run `bun run movie` after setup and open [Movie Night](http://127.0.0.1:4360/). Choose a film, select two seats together and hold the pair. Open **Moon Ticket** in a second tab, enter the four digits and confirm. The first tab updates when the booking goes through.

The [Movie Night guide](apps/movie-night/README.md) covers the Apple TV and Google TV remotes, the iPhone app and its offline Apple Watch ticket. The local box office uses three fictional films. It needs no model key or payment.

### More examples in the local app

The local app includes all four playground examples. Try **Stats** for interactive charts, **Hosts** for a broadcast timer and platform filter, or **World SVG** for a diagram of the continents. **Travel** plays a Lisbon itinerary and **Gallery** shows layout and text components.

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

### Apple TV and Google TV

The TV changes are on `main`, after the 0.2.1 release. We tested the Apple TV 4K simulator on tvOS 27.2 and a 1080p Google TV emulator on Android 16 (API 36, ARM64). Google TV uses the Android APK. See [the 32-bit limitation](#known-gaps) before trying a physical TV.

With the replay server on port 4350, build from the repository root for your target. For Apple TV, use an Apple TV simulator with the tvOS Rust target and matching Hermes bundle. For Google TV, use a 64-bit TV emulator and forward its port 4350 to the replay server.

```sh
bun run build
bun run heavy -- bun apps/demo/exact.mjs ios --tvos --no-install
bun run heavy -- bun apps/demo/exact.mjs android --abis arm64-v8a --no-install
```

Install the printed app bundle or APK on the corresponding simulator. Browse with Up and Down, press Select to play a recording, then move right to the reply. Try these checks with the remote.

- **Airport** — Choose Train and Jamaica. The transfer and 5:50 pm arrival stay selected through Zoom in and Fit. On tvOS, use the buttons below the map so the arrow keys stay available for navigation.
- **Charts** — On Visits by month, press Next point once for January (8,200 visits) and again for February (9,600). Open Data with one press, check all six months, then close it. Previous point should return to January.
- **Race** — Choose Pit now to put Orange first. One press of Pause should stop both cars. Resume should restart them from the same positions.
- **Festival** — Add Ember to see a 30-minute overlap. Remove Aster to clear it.

To repeat the [Apple TV chart test](apps/demo/tests/tvos-charts.json) with [agent-device](https://github.com/callstack/agent-device), open the demo in a fresh tvOS simulator session named `tv`. Focus **Charts** in the sidebar without pressing Select, then run this from the repo root.

```sh
bun run heavy -- agent-device --session tv batch --steps-file apps/demo/tests/tvos-charts.json --on-error stop
```

### Windows and Linux

From a clone of `main`, install Bun and Rust with rustup. See the [desktop workflow](.github/workflows/desktop.yml) for Linux system packages. On Windows x64, use the MSVC Rust toolchain, Visual Studio C++ Build Tools and the Windows SDK.

```sh
bun run setup:desktop
bun run test -- linux --only-host app.test.contract tests/map.test.contract
```

Replace `linux` with `windows` on Windows. The [manual GitHub Actions run](https://github.com/gabimoncha/openui-exact/actions/workflows/desktop.yml) also checks SVG interaction, motion, charts and tables. Exact runs the tests headlessly. A Mac can run the Linux drawing code, but only a Linux machine tests the Linux build.

### Terminal

Exact's terminal host draws the same reply in cells. The terminal demo is a Rust binary that plays one recording as it streams. It runs the bridge in a Bun worker, so it needs Bun on `PATH` when it runs. The first build takes about 2 minutes.

| Host     | Build it                 | Run the demo                                               | Test it                    |
| -------- | ------------------------ | ---------------------------------------------------------- | -------------------------- |
| Terminal | `bun run build:terminal` | `apps/terminal/target/host-dev/openui-terminal /dashboard` | `bun run test -- terminal` |

Pass a [recording name](fixtures/streams) as the location, such as `/order` (the default), `/airport`, `/race` or `/orbit`. `--speed 4` plays it four times as fast. Tab moves between controls, Enter presses, and Ctrl-\ quits. `--print` waits for the reply to end and writes it once:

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

## Known gaps

- **Windows and Linux.** Since 0.2.1, these hosts draw a route diagram with selectable stops and zoom controls, without street tiles. [Headless tests](https://github.com/gabimoncha/openui-exact/actions/runs/49044976190) leave window management and OS accessibility unverified.
- **Android.** Exact ships prebuilt Hermes bundles for `arm64-v8a` and `x86_64`. A 32-bit-only phone or TV cannot install the TypeScript demo. [exact#4038](https://github.com/expo/exact/issues/4038) remains open. Exact [fixed ARMv7 detection](https://github.com/expo/exact/commit/754005f9553450698364ee303ff2b475ac11a944), but the prebuilt bundle is still missing.
- **Large text.** Segmented control labels can overflow at the largest text size. On iOS, popover text can clip. The badge fix below covers a different control.
- **Terminal.** The demo plays one recording per launch. Live chat and edit patches require the graphical demo. The terminal supports interactive maps, text drawings, motion and collapsible accordions. Charts use text bars. `Code`, `Icon`, `Image`, `Link`, `Popover`, `Quote`, `Slider` and `Timer` show a type and label when used as standalone controls.
- **Component coverage.** The default library omits Intelligent UI's YouTube, HtmlView, Math, Flashcard and Celebration components. A new component with its own view requires a renderer build.
- **Repeated values.** Two uses of one Timer statement share a running state. Declare separate timers to run them independently. An `@Each` row can show stale text when an item changes from `null` to an overflowing number such as `1e309`, or when its data looks like a state reference.

### Issues we reported to expo/exact

The Exact team closed seven reports with fixes. The links show the upstream changes. We have not retested every fix on hardware.

| Report                                                  | What changed                                               | Upstream commit                                                                        |
| ------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [exact#3984](https://github.com/expo/exact/issues/3984) | Terminal query flags leave the following host flag intact. | [Fixed](https://github.com/expo/exact/commit/8f31d97ff5cdbc8558a2d3c0b14e8a6d018b6efa) |
| [exact#3985](https://github.com/expo/exact/issues/3985) | Badges wrap at the largest accessibility text size on iOS. | [Fixed](https://github.com/expo/exact/commit/8f31d97ff5cdbc8558a2d3c0b14e8a6d018b6efa) |
| [exact#3986](https://github.com/expo/exact/issues/3986) | Apple frame measurements include streamed updates.         | [Fixed](https://github.com/expo/exact/commit/0e741e76659f33c0976e8060c17ff74efb51b4b8) |
| [exact#3987](https://github.com/expo/exact/issues/3987) | Scrolling waits for a new view to appear.                  | [Fixed](https://github.com/expo/exact/commit/376938264014952c31619e66d2d3c102e409b739) |
| [exact#3988](https://github.com/expo/exact/issues/3988) | Android text area placeholders wrap.                       | [Fixed](https://github.com/expo/exact/commit/376938264014952c31619e66d2d3c102e409b739) |
| [exact#4039](https://github.com/expo/exact/issues/4039) | tvOS backgrounds follow the system appearance.             | [Fixed](https://github.com/expo/exact/commit/d2dfa38c81014abc6c3bdb743a978a97e5ef736c) |
| [exact#4040](https://github.com/expo/exact/issues/4040) | The Siri Remote can focus controls on tvOS.                | [Fixed](https://github.com/expo/exact/commit/d2dfa38c81014abc6c3bdb743a978a97e5ef736c) |

## Performance

<details>
<summary>Earlier measurements for streaming, scrolling and native rendering</summary>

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

</details>

## Develop

After [setup](#run-the-demo-locally), run these checks one at a time. They work with recorded replies and local test servers, without an API key.

| Command                                | What it checks                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run check`                        | Strict types, lint, unused code, [Spock models](specs/README.md), Contract builds and the installable tarball                             |
| `bun run test`                         | Bridge behavior, upstream conformance, server integration and Exact's web tests                                                           |
| `bun run test:e2e`                     | A real browser streams and edits a reply, changes the map route, moves power between systems, resolves a festival clash and pauses a race |
| `bun run test -- terminal --only-host` | Rust worker and CLI tests, then keyboard journeys and rendered terminal frames                                                            |

For quick feedback while editing, run `bun run check:fast` and `bun run test:fast`. See [how to run focused checks and inspect browser screenshots](docs/agents/checks.md).

### Build the static docs and playground

After `bun run setup:web`, run `bun run pages:build`. Serve `dist` with a static file server and open `/openui-exact/`. GitHub Pages serves `dist/openui-exact` at that path. Both the [playground](docs/playground) and [Movie Night](apps/movie-night/preview) use the package visitors download. Run `bun run test:pages` to test the built site in a browser.

The [Fumadocs reader](docs/reader) builds static HTML and a local search index from the Markdown guides. Its dependencies install separately. For a docs-only update, pass a directory of released archives to `bun run pages:build <directory>` to keep those downloads and build the playground against the current release.

## License

[MITNC-1.0](LICENSE) is a source-available license. It grants MIT-style permissions, including commercial use, except to Anthropic and the other parties defined in Section 2. Third-party code retains its original licenses. See the [package notices](packages/openui-exact/LICENSE).
