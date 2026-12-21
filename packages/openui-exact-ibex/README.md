# OpenUI for Exact 3

Experimental renderer for apps using the Exact 3 beta. The native app evaluates OpenUI Lang in Ibex. Web uses browser JavaScript. The published `openui-exact` package is for Exact 2.

## Run a fresh app

You need Bun and the Exact 3 beta CLI. In a clone of openui-exact, run `bun run ibex pack` to print the path to the preview archive. From a new directory, use that path in the first command below. Bun's hoisted linker keeps the installed code inside the app, where Exact can read it.

```sh
bun add --linker hoisted /path/to/openui-exact-ibex-0.1.0-preview.1.tgz
bun run openui-exact-ibex web
exact --static-web build . --out dist
bun run openui-exact-ibex serve
```

Open [the sample](http://127.0.0.1:4362/). Choose **Use the default** to put **Atlas** in the field. **Clear** empties it. **Replay** requests a new reply. No model key is required.

For a native app, use `ios`, `android` or `macos` instead of `web` in a fresh directory, then build with that host's Exact tools. Keep the sample server running. A development Android build needs cleartext loopback access and `adb reverse tcp:4362 tcp:4362`. Remove the forwarding afterward with `adb reverse --remove tcp:4362`.

## Connect your server

Edit `screen.contract` and rerun the same preparation command before building. It regenerates `app.contract` and leaves your app manifest, native modules and TypeScript source alone.

```contract
OpenUIStream(endpoint=`https://example.com/reply?run=${run}`, message="project")
```

Mount the component once outside conditionals. Use a unique URL for each request and pass an empty endpoint to disconnect. Choose the endpoint in trusted app code. The optional `library` defaults to `"default"`. Use `"fixtures"` for the specification library.

Return HTTP 200 with `Content-Type: text/event-stream`. Flush each event with a blank line. Send only the new OpenUI Lang text in each `t`.

```text
data: {"t":"root = Col([title])\n"}

data: {"t":"title = Title(\"Hello\", \"lg\")\n"}

event: end
data:

```

The reader makes one GET and renders partial replies with controls disabled. Only `end` enables interaction. An error event, malformed chunk, premature disconnect or response over 2 MiB leaves the partial reply disabled. Replay starts over. Use HTTPS or a development URL on `127.0.0.1` with an explicit port. Redirects are refused. For web, serve the package's `openui-assets` folder next to the page and allow your app origin on cross-origin feeds.

## Wire an existing app manually

1. Install the preview archive with `bun add --linker hoisted ./openui-exact-ibex-0.1.0-preview.1.tgz`.
2. Append the target's Contract file to your app entry at build time, after your root component. For example, join your source with `node_modules/openui-exact-ibex/ios.contract`. Use a fresh output file on every build. The portable files are `ios`, `android`, `macos`, `web`, `windows`, `linux` and `terminal`, each ending in `.contract`.
3. Expose a TypeScript source in `app.ts` and grant clock and random access for date and random functions.

```ts
import { renderOpenUI } from 'openui-exact-ibex';

export const grants = `clock
crypto.random`;
export const openui: import('./app.contract').TypeScriptSources['openui'] = (
  library,
  message,
  text,
  done,
  base,
  checkpoint,
  node,
  kind,
  value,
) => renderOpenUI(library, message, text, done, base, checkpoint, node, kind, value);
```

Call `openui(library, message, text, done, base, checkpoint, node, kind, value)` from Contract. Use `"default"` for the app library or `"fixtures"` for the OpenUI specification examples. Give each reply a stable message ID. Pass the entire received text on each update and set `done` only at the end. Use empty strings for unused arguments.

Draw the returned `ui` with `OpenUIReply(ui=result.ui, press=press, edit=edit)` inside an optional match. On a press or edit, pass back the latest checkpoint, node ID, `"press"` or `"edit"` and the new string value. Serialize actions per message. Replace the checkpoint after each call. Consume the new events in `ui.events` once. The checkpoint holds private form state and source text. Keep it local and never accept one from a model.

For an edited reply, use a new message ID and pass the base message ID and base checkpoint. The old reply stays disabled while the edit streams. On completion, keep the returned checkpoint for subsequent actions. While `ui.ticking` is true, send an edit with an empty node ID and value `"tick"` once per second. Cell-based motion uses `"frame"` every 100 ms.

To use the stream component, follow the graphics setup below, copy `modules/feed` as well, register `local/feed` in `packages`, and include `use openui-feed from "local/feed"` and the package's `stream.contract` after your root component. The component handles checkpoints and actions. Use the lower-level calls above for custom tool handling or edit patches.

## Graphics

For iOS, macOS, Android or web, use the matching `-native.contract` file with `renderNativeOpenUI`, copy `modules/illustration` into your app's `modules` directory and add `local/illustration` to `packages` in `app.json`. Serve `openui-assets` beside the web entry point. Apple uses MapKit and web uses MapLibre with public map tiles. Android requests the visible [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) and falls back to the route and stops without a network connection. Before distributing an app, choose a tile service suited to your traffic and follow its attribution and cache policies. The provider receives tile coordinates and the app identifier. The portable views show diagrams in text and keep the interactive controls.

## Tool calls

`createIbexRenderer({tools})` creates a renderer with a host-provided asynchronous callback. Accept only tool names and argument shapes your app authorizes. Queries can run again on a fresh call. Keep reads idempotent and perform writes through explicit mutations. Without a provider, queries keep their defaults and explicit tool calls report an error.
