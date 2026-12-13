# Movie Night on Exact 3 and Ibex

Pick **Take me to space**, tap **B4** and **B5**, then review the $48 total. **Change seats** keeps the pair. Pick two different rows to see why those seats can’t be booked together. **Confirm demo booking** shows a ticket. Nothing is charged or saved.

This is an offline phone experiment. The [published playground](https://gabimoncha.github.io/openui-exact/movie-night/) and the [TV and phone handoff](../../apps/movie-night/README.md) still use the released renderer.

![B4 and B5 selected on an iPhone 17 simulator and a Samsung Galaxy S20+, followed by the same $48 ticket](proof/movie-night.webp)

The captures are synchronized by screen change. The tap markers use the recorded positions. [Compare the web and native seat controls](proof/seats.webp).

## Run it

Start with the [repository setup](../../README.md#run-the-demo-locally). You need Git, Rust 1.100.1, and esbuild 0.28.2 on your path. The first run downloads a pinned [Exact 3 checkout](https://github.com/expo/exact3/tree/3fb8482bff6d2d912ae53d98159837cc0e51133b) and its Rust dependencies under the project’s heavy lock. Run these from the repository root, one at a time.

```sh
bun run movie:mobile test
bun run movie:mobile ios
bun run movie:mobile android
```

- **test** builds both Contract targets and runs the compiled bytecode through Exact’s Ibex runtime on your computer. It checks all three replies, then compares every available tap from each reachable seat selection with the existing renderer.
- **ios** requires Xcode, an iOS simulator runtime and Rust’s `aarch64-apple-ios-sim` target. Install `target/exact3-mobile/Movie Night.app` on an Apple Silicon iPhone simulator.
- **android** requires JDK 17, Android Studio’s Kotlin compiler, the Android SDK, NDK, build tools and Rust’s `aarch64-linux-android` target. Install `target/exact3-mobile/movie-night.apk` on an ARM64 Android device. It is locally signed for testing.

Both apps use `dev.openui.exact3.movie`. Building never installs or launches an app.

## What runs on the phone

The Exact 3 compiler rejects dynamic property lookups in the full renderer bundle. [Preparation](prepare.ts) runs OpenUI’s parser and this repository’s bridge at build time on the [box office programs](../../apps/server/movie-program.ts). It takes three snapshots of each stream and extracts the interactive drawing’s labeled layers, `@Set` steps and active-seat expressions.

[Contract](app.contract) plays the snapshots and presents the auditorium as native controls. [Ibex](selection.ts) evaluates the prepared expressions on each tap. The VM resets between calls, so Contract passes the previous bindings back in. Only the drawing’s active labels count as seats. The app allows review only for a pair the box office offers.

The [Android patch](android-ibex.patch) connects Exact’s HWUI shell to the session’s Ibex runtime and keeps the system icons legible against the dark background. The [build script](../../tools/movie-mobile.ts) applies it only to an exported copy in `target/exact3-mobile/`. Apple’s host already accepts the compiled bytecode.

This tests Movie Night’s small expression set. It cannot parse a new model reply on the phone, render arbitrary SVGs, or reserve seats at the shared box office.
