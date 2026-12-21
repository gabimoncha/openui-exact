# OpenUI for Exact 3

Experimental renderer for apps using the Exact 3 beta. The native app evaluates OpenUI Lang in Ibex. Web uses browser JavaScript. The published `openui-exact` package is for Exact 2.

## Connect a reply

1. Install the preview archive with `bun add ./openui-exact-ibex-0.1.0-preview.1.tgz`.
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

## Graphics

For iOS, macOS, Android or web, use the matching `-native.contract` file with `renderNativeOpenUI`, copy `modules/illustration` into your app's `modules` directory and add `local/illustration` to `packages` in `app.json`. Serve `openui-assets` beside the web entry point. Apple uses MapKit and web uses MapLibre with public map tiles. Android requests the visible [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) and falls back to the route and stops without a network connection. Before distributing an app, choose a tile service suited to your traffic and follow its attribution and cache policies. The provider receives tile coordinates and the app identifier. The portable views show diagrams in text and keep the interactive controls.

## Tool calls

`createIbexRenderer({tools})` creates a renderer with a host-provided asynchronous callback. Accept only tool names and argument shapes your app authorizes. Queries can run again on a fresh call. Keep reads idempotent and perform writes through explicit mutations. Without a provider, queries keep their defaults and explicit tool calls report an error.
