# Try OpenUI on Exact 3

Choose **Route to JFK**, then **Train** and **Jamaica**. The arrival changes to **5:50 pm** and the transfer note reads **Change for the AirTrain**. **Name a project** exercises text entry and bound actions. **Update an order** uses OpenUI's smaller specification library.

The [released renderer](../../README.md) still uses Exact 2. This preview runs the same parser, evaluator, state management and component adapters in a fresh Ibex realm on each native call. The [Movie Night experiment](../../experiments/exact3-mobile/README.md) used a screen built specifically for seat selection. Here the reply selects the layout and controls at runtime.

## Run locally

[Watch the iPhone run at 2.5× speed](proof/airport.webp) · [See the Android map](proof/android-after.webp) · [See the native Mac chart](proof/charts.webp)

Start with [repository setup](../../README.md#run-the-demo-locally). You need Git, pnpm 10.33.0 and Rust 1.100.1. The [SDK script](../../tools/ibex-sdk.ts) fetches pinned copies of [Exact](https://github.com/expo/exact/tree/5eeac16757638be21e521f48b2f6e58ae3e31743), [Ibex](https://github.com/expo/ibex/tree/2be5c37184e81e79591aa8ccfee84085c9f7bfe3) and [the OpenUI 1.3.1 fork](https://github.com/gabimoncha/openui/tree/d69d6e033cfd257fd3f96a605d61edb732737464/packages/lang-core/src/exact.ts) under `target/exact-current`. It uses esbuild 0.28.2 or installs it locally. Run one build at a time from the repository root.

```sh
bun run ibex test
bun run ibex web
bun run ibex:serve
```

Open [the web app](http://127.0.0.1:4362/). Leave the server running for the phone and Mac apps. On iOS, Android, macOS and web, each reply uses one server-sent event stream. The reader sends the latest OpenUI Lang text to the renderer while the connection stays open. Buttons become active after the end event. Parsing, form validation, actions and drawing all happen in the app. No model key is required. Maps use network services.

For a reply of your own, add `--custom` to the phone, Mac or web build. Start `bun run ibex:serve ./reply.oui`, then choose **Your OpenUI program**. Edit the file and press **Replay** to try another reply in the same binary. Use a file you intend to share with local clients. The server binds to loopback and accepts files up to 256 KiB.

## Targets

Build outputs live under `target/exact-current/renderer/`. Building never installs an app.

| Command                 | Result                                                                                                                                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun run ibex ios`      | `OpenUI.app` for the Apple Silicon iPhone or iPad simulator. Requires Xcode and Rust's `aarch64-apple-ios-sim` target.                                                                                                                                                         |
| `bun run ibex android`  | `openui.apk` for ARM64, using [Exact's Android tools](https://github.com/expo/exact/blob/5eeac16757638be21e521f48b2f6e58ae3e31743/docs/site/pages/platforms/android.md). Forward `adb reverse tcp:4362 tcp:4362` and remove it afterward with `adb reverse --remove tcp:4362`. |
| `bun run ibex macos`    | A native development app in `macos/.exact/build/macos/`.                                                                                                                                                                                                                       |
| `bun run ibex web`      | Static browser code in `web-site/`. The browser runs JavaScript.                                                                                                                                                                                                               |
| `bun run ibex linux`    | Linux target check and hostless interaction tests. A desktop window requires Linux and GTK.                                                                                                                                                                                    |
| `bun run ibex windows`  | Compiles a Windows plan and sends pointer events through the [Windows presenter](windows.rs). Win32 needs Windows x64, MSVC and clang-cl.                                                                                                                                      |
| `bun run ibex terminal` | Run `terminal/openui-terminal` in an interactive terminal.                                                                                                                                                                                                                     |
| `bun run ibex pack`     | An experimental tarball for [a fresh app or an existing integration](../../packages/openui-exact-ibex/README.md).                                                                                                                                                              |

Linux, Windows and the terminal embed the raw recordings for offline playback. The desktop previews show labels for images and links and omit clipboard writes. Windows also shows text fields as read-only values. The portable drawing fallback keeps the marker and part buttons. In the terminal, step the timer or animation with **Advance one second** or **Next frame**.

[Exact's beta](https://github.com/expo/exact/blob/5eeac16757638be21e521f48b2f6e58ae3e31743/docs/site/pages/platforms/index.md#not-in-the-beta) has no general tvOS or watchOS build command. Google TV still needs a remote-control test with the ARM64 Android app. The earlier [TV and Watch examples](../movie-night/README.md) use the released stack.

## What the tests check

`bun run ibex test` packs the library, compiles an app against that archive, then supplies [programs and actions](../../tools/ibex-verify.ts) after compilation. The [Ibex driver](verify.rs) hands each fresh call only the previous checkpoint and the new input. The test compares every visible output field, error and newly delivered event with the existing bridge. Per-realm timings, revision counters and already delivered events are excluded.

The test also installs the archive in an empty directory, runs the starter command and compiles an iOS plan. The [Contract tests](app.test.contract) use a deterministic recording in place of the network and mount the results with both the iOS and Android views. They cover disabled controls during streaming, actions that change a field, selecting a route and stop, and emitting an assistant event once. The [Android regression test](android.test.contract) types a name, clears it and restores the default while the field keeps focus. These checks cannot verify on-screen layout, real touch handling or map tiles.

After `bun run ibex web`, stop the local server and run `bun run test:ibex`. The [browser tests](renderer.e2e.ts) start their own server and check typing, a map marker and the chart readout. A controlled response checks disabled controls before completion, an interrupted reply, replay and cancellation. The [Linux test](linux.rs) edits a field and the [Windows test](windows.rs) clicks through an order. Both use the host's headless presenter, so they can run on a Mac without testing GTK or Win32.
