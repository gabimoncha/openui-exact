# Movie Night

Pick a film with a TV remote, choose two seats in an OpenUI reply and confirm on a phone. An iPhone can also send the ticket to a paired Apple Watch.

## Try it in one tab

Open [Movie Night on GitHub Pages](https://gabimoncha.github.io/openui-exact/movie-night/). Choose **Take me to space**, select **B4** and **B5** and review the $48 total. Use **Change seats** to edit the pair or **Confirm demo booking** to preview the ticket on a phone and watch. Reload to see the same pass. **Start over** clears it.

The [preview](preview/app.contract) replays the box office’s OpenUI programs in your browser. Each tab has its own seats. There’s no payment, account or device pairing. Run the local version below for shared seat availability, four-digit codes and real device handoff.

## Try it in two tabs

Run [setup](../../README.md#run-the-demo-locally) once. Run the following from the repository root.

```sh
bun run movie
```

1. Open [Movie Night](http://127.0.0.1:4360/) and choose **Take me to space**. The box office streams _Echo Nine_ and its seating plan.
2. Select **B4** and **B5** on the drawing or with the labeled buttons. The pair turns gold. Choose **Hold B4 B5 together**.
3. Use **Open Moon Ticket** to open the [phone view](http://127.0.0.1:4360/phone/). Enter the four digits, check the film and seats, then confirm. The TV updates within a few seconds. Reload the phone tab to see the saved ticket.

Until you confirm, you can release the seats on the TV. A hold expires in ten minutes. Confirmed seats are unavailable to other viewers of the same showing. Ctrl-C stops the server and resets its inventory. The phone keeps its most recent ticket until you confirm another.

## Try it on simulators

Keep `bun run movie` running. The server listens only on this computer. Each of the following commands builds one app under the repository's heavy lock. Use the [native prerequisites](../../README.md#apple-tv-and-google-tv) for your platform.

```sh
bun run movie -- screen ios --tvos --no-install
bun run movie -- screen android --abis arm64-v8a --no-install
bun run movie -- phone ios --watchos --no-install
```

- **Apple TV** — Install the printed Movie Night app on an Apple TV simulator. Use the remote to select a prompt, then move to the labeled seats below the drawing. Select a seat again to clear it.
- **Google TV** — Install the APK on an ARM64 TV emulator. Forward the emulator's port 4360 to the host with `adb -s <emulator-serial> reverse tcp:4360 tcp:4360`. Use the D-pad and Select.
- **iPhone and Apple Watch** — Use a paired simulator set. Install Moon Ticket on the iPhone and the nested `Watch/Moon Ticket.app` on the Watch. Open Moon Ticket on the iPhone first, then on the Watch. Enter the TV code on the iPhone, confirm and wait for the same pass reference on the Watch. If the Watch opened before the phone registered its companion, reopen the Watch app once. After syncing, the Watch can reopen the ticket with the phone and server offline.

Only the native iPhone app syncs with Apple Watch.

To choose seats and confirm a demo ticket on one phone, try the [expo/exact and Ibex experiment](../../experiments/exact3-mobile/README.md). It reads current availability from the local box office and needs no TV.

## What runs where

The [local box office](../server/movie.ts) matches a preset request to a fictional film and [generates OpenUI Lang](../server/movie-program.ts) using current seat availability. There is no model request or payment. The [screen](screen/app.contract) uses the normal renderer and its `InteractiveSvg` bindings. The server verifies each pair and owns the price.

The [phone](phone/app.contract) previews a hold before confirming it. Only confirmation writes the six saved fields shared with the [Watch companion](phone/watch.contract). The Watch displays those fields offline. This version of Exact cannot run the OpenUI TypeScript bridge on watchOS.

Run `bun test ./apps/server/movie.test.ts` for the stream and reservation rules. Run `bun run test:movie` for the two-tab browser journey and a 320 px wide screen. The browser test starts and stops its own box office. Run `bun run movie -- phone test web` to check that losing the connection during confirmation preserves the previous pass.
