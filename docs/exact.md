# Expo Exact renderer

Use [OpenUI Lang](https://www.openui.com/docs/openui-lang/renderer) in an [Expo Exact](https://github.com/expo/exact) app. The TypeScript bridge parses the reply as it arrives. Contract views draw it with the browser DOM, UIKit, AppKit, Android Canvas or terminal cells.

## Try it

Run `mise run setup` once in this repository, then `mise run dev`. Open the printed URL and choose **Airport**. Select **Train** and pick **Jamaica**. The map shows the rail route, the arrival changes to 5:50 pm and the stop shows the transfer. The [recording](../fixtures/streams/airport.jsonl) uses sample data. It needs no model key.

## Install

Build a tarball from this checkout with `cd packages/openui-exact && bun pm pack`. In your Exact app, run `bun add` with the path to the resulting `openui-exact-0.1.0.tgz`. The package includes TypeScript declarations and both Contract entry points.

## Library

Use the same library to generate the model prompt and to create the bridge. Generate the prompt on your server. Keep one bridge in the app's TypeScript data module.

```ts
import { createOpenUIBridge, defaultLibrary, generatePrompt } from 'openui-exact';

const system = generatePrompt(defaultLibrary);
const bridge = createOpenUIBridge({ library: defaultLibrary });
```

The [component reference](components.md) lists the positional arguments. Use [the prompt guide](prompting.md) to check a model response. To add your own component, use `extendLibrary` and map it to a Contract view. The [demo data module](../apps/demo/app.ts) adds a component to the fixtures library.

## Render a streamed message

Give each reply a unique ID. Pass the entire text received so far on each update and set the third argument to `true` when the response ends.

```ts
const partial = bridge.view('trip', 'root = Col([Title("Harbor")', false);
const ready = bridge.view('trip', 'root = Col([Title("Harbor")])', true);
```

For server-sent events, [wire the TypeScript sources to Contract](../README.md#use-it-in-your-own-exact-app). The complete example declares the network grant, reads `openuiStream`, refreshes `openuiView` after actions and passes the snapshot to `OpenUIRenderer`. Replace the recording URL with your endpoint. Send JSON objects with a `t` string and finish with an `end` event.

## Actions and forms

Controls become active when the reply finishes. A selection updates a bound variable locally. The bridge evaluates dependent expressions and returns the new snapshot. A button can run `@Set`, ask the assistant a question with `@ToAssistant`, or call a tool with `@Run`. Handle outgoing requests in `ui.events`. A named form checks its fields before it sends values.

### Map

```text
root = Col([trip, Text($stop)])
$stop = "Pier"
trip = Map($stop, route, [{label:"Pier", x:40, y:80}, {label:"Park", x:250, y:50}])
route = Svg([Line(40,80,250,50,"chart1",5)], "0 0 300 130", "Harbor route")
```

The drawing supplies the map, including any roads or routes. Use the same coordinates as the SVG viewBox for each marker. Give each a unique label and bind the first argument to a string variable. A tap on Park sets `$stop` to `"Park"`. The renderer accepts up to 64 markers. It makes no tile or routing requests.

Pinch or use the zoom buttons to magnify the map up to 4×. Pan inside the enlarged view. Press the percentage to fit the full map again. Zoom stays local to the view. A route can change independently when a control changes its bound variable.

## Terminal

Run `mise run build:terminal` and then `apps/terminal/target/host-dev/openui-terminal /airport`. Tab moves focus. Enter activates the focused control. Choose **Zoom** to inspect a 2× raster, move with **Left**, **Right**, **Up** and **Down**, then choose **Fit**. The marker buttons write the same values as the graphical pins.

For a custom host, import `OpenUITerminalRenderer` from `openui-exact/terminal`. The [terminal app](../apps/terminal/terminal.contract) sends presses and edits to a [Bun worker](../apps/terminal/worker.ts) that returns updated snapshots. It uses the same OpenUI program as the GUI.

## Tools and errors

Pass a `tools` function to `createOpenUIBridge` to answer queries and mutations. The [demo](../apps/demo/app.ts) forwards them to its server. Check `ui.loading` for pending queries, `ui.errors` for parse and tool errors, and the action acknowledgment's `ok` and `error` fields for failed actions. Call `bridge.forget(id)` when the app discards a reply.
