# Movie Night on expo/exact and Ibex

For arbitrary replies and components, use the [general Ibex renderer](../../apps/ibex/README.md).

Pick **Take me to space**, tap **B4** and **B5**, then review the $48 total. **Change seats** keeps the pair. Pick two different rows to see why those seats can’t be booked together. **Confirm demo booking** shows a ticket. Nothing is charged or saved.

This experiment runs [OpenUI’s parser and evaluator](https://github.com/gabimoncha/openui/tree/d69d6e033cfd257fd3f96a605d61edb732737464/packages/lang-core/src/exact.ts) on the phone. The [published playground](https://gabimoncha.github.io/openui-exact/movie-night/) and the [TV and phone handoff](../../apps/movie-night/README.md) still use the released renderer.

The same running iPhone app before and after the server holds D6 and D7. [Watch the booking](proof/live.webp).

![D6 and D7 available on the left and sold on the right](proof/availability.webp)

## Run it

Start with the [repository setup](../../README.md#run-the-demo-locally). You need Git, pnpm 10.33.0 and Rust 1.100.1. The [build script](../../tools/movie-mobile.ts) stages [expo/exact](https://github.com/expo/exact/tree/5eeac16757638be21e521f48b2f6e58ae3e31743), [Ibex](https://github.com/expo/ibex/tree/2be5c37184e81e79591aa8ccfee84085c9f7bfe3) and the [lang-core 1.3.1 fork](https://github.com/gabimoncha/openui/tree/d69d6e033cfd257fd3f96a605d61edb732737464) under `target/exact-current`. It uses esbuild 0.28.2 from your path or installs a local copy. The first builds take several minutes.

Run `bun run movie:mobile test` from the repository root. Then build the host you want, one at a time.

- **iOS** — `bun run movie:mobile ios` builds `target/exact-current/Movie Night.app`. Install it on an Apple Silicon iPhone simulator. Requires Xcode, the iOS simulator runtime and Rust’s `aarch64-apple-ios-sim` target.
- **Android** — `bun run movie:mobile android` builds `target/exact-current/movie-night.apk`. Install it on an ARM64 Android device. See [Exact’s Android prerequisites](https://github.com/expo/exact/blob/5eeac16757638be21e521f48b2f6e58ae3e31743/docs/site/pages/platforms/android.md). Connect the test phone over USB and run `adb reverse tcp:4360 tcp:4360`. Remove the forwarding with `adb reverse --remove tcp:4360` when done.
- **macOS** — `bun run movie:mobile macos` builds `target/exact-current/app/.exact/build/macos/MovieNight.app` on an Apple Silicon Mac with Xcode.
- **Web** — `bun run movie:mobile web` builds the same views for the browser. The browser runs the package as JavaScript.

Both phone apps use `dev.openui.exact3.movie`. Building never installs or launches them. These are development builds with HTTP enabled for the local server. The [Android appearance patch](android-bars.patch) keeps system icons light on the dark surface. The build reverts it after packaging. Android uses Exact’s own Ibex integration.

Start the box office with `bun run movie ibex`. Leave it running while you open the app or visit [the local web build](http://127.0.0.1:4360/). The server binds to loopback. It generates tomorrow’s screenings and reads current inventory. There is no model account or API key.

## Offline desktop checks

- **Linux** — `bun run movie:mobile linux` checks the Linux target and runs two hostless journeys. To open a window on [Linux x86-64 with GTK](https://github.com/expo/exact/blob/5eeac16757638be21e521f48b2f6e58ae3e31743/docs/site/pages/platforms/linux.md), run `exact dev linux` in `target/exact-current/linux` with the matching Exact tools.
- **Windows** — `bun run movie:mobile windows` compiles the plan and runs [the Windows presenter](windows.rs) headlessly. It presses the painted controls and verifies the final ticket. The generic Windows plan viewer has no script provider. The staged Cargo example provides one. With the staged SDK on Windows x64, MSVC and clang-cl, run `cargo run --locked --profile host-dev -p exact-windows --features script --example movie_windows` in `target/exact-current/sdk` to try the Win32 window.

Linux rejects HTTP alongside TypeScript. Windows restricts automatic HTTP reads. Both builds bundle the three raw programs and parse them in Ibex at runtime. Windows also omits the decorative images. Headless checks on a Mac do not exercise GTK or Win32.

[Exact’s current beta](https://github.com/expo/exact/blob/5eeac16757638be21e521f48b2f6e58ae3e31743/docs/site/pages/platforms/index.md#not-in-the-beta) has no general tvOS or watchOS build command. The experiment has no TV remote or terminal layout.

## What runs on the phone

The [box office](../../apps/server/movie.ts) serves the same OpenUI Lang program it streams to the released app. Exact’s new native hosts cannot subscribe to server-sent events. They request three growing prefixes over HTTP instead. [Contract](app.contract) keeps the text and passes it to [the app](app.ts), which calls `createStreamingParser().set` in Ibex. Only the final reply enables seat selection.

Each tap starts in a fresh JavaScript realm. Contract passes the text, previous bindings and seat name back to Ibex. OpenUI evaluates the drawing’s `@Set` steps in order, then evaluates its active labels. The app maps these to native seat buttons. Only a pair offered by the cinema can proceed to review.

The parser accepts new programs at runtime. The screen understands Movie Night’s title, showing and interactive drawing. It does not render arbitrary OpenUI layouts or hold seats at the shared box office.

## What the tests prove

The [Contract tests](app.test.contract) cover partial delivery and changing films during a request. The [network test](network.test.contract) retries a failed request. The [mobile checks](verify.rs) run compiled bytecode through Exact’s Ibex carrier. They compare every tap from every reachable selection with the [existing bridge](oracle.ts) and check held seats, a sold-out screening and an unrelated binding. The [parser checks](conformance/cases.ts) compare complete parse results against the repository’s independent lang-core dependency, including partial replies, redefinitions, edits and recorded streams. The validation-only fixture has no program to parse.

The [original recording](proof/movie-night.webp) and [seat comparison](proof/seats.webp) show the earlier offline prototype.
