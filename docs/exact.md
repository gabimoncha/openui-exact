# OpenUI for expo/exact

Use [OpenUI Lang](https://www.openui.com/docs/openui-lang/renderer) in an [Expo Exact](https://github.com/expo/exact) app. The TypeScript bridge parses the reply as it arrives. Contract views draw it with the browser DOM, UIKit, AppKit, Android Canvas or terminal cells.

## Try it

Open the [playground](https://gabimoncha.github.io/openui-exact/) and choose **Airport**. Select **Train** and pick **Jamaica**. The map shows the rail route, the arrival changes to 5:50 pm and the stop shows the transfer. The [recording](../fixtures/streams/airport.jsonl) uses sample data. It needs no model key.

## Install

Run this in your Exact app. The package includes TypeScript declarations and both Contract entry points.

```sh
bun add https://gabimoncha.github.io/openui-exact/openui-exact-0.1.0.tgz
```

For the local replay server, clone the [repository](https://github.com/gabimoncha/openui-exact), run `bun run setup:web` once, then `bun run dev`. You need Bun, Git and rustup. The [playground source](playground/app.ts) shows how to use recorded chunks without a server.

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

### Interactive SVG

Choose **Orbit** in the demo or run the terminal with `/orbit`. Pick the radio dish and press **+5 W**. The [spacecraft](../fixtures/streams/orbit.jsonl) now assigns 30 W to the radio and keeps 15 W in reserve.

```text
root = Col([panel, Text($note)])
$part = "Cabin"
$note = "Pick a system"
panel = InteractiveSvg($part, station, ["Cabin", "Radio"], @Set($note, "Inspecting " + $part))
station = Svg([Rect(25,30,100,60,"chart1"), G([Circle(215,60,30,"chart2"), Circle(215,60,12,"ink")])], "0 0 300 120", "Station")
```

Give each top-level shape or group one label in drawing order. Use an empty string for a background. The first occurrence of each nonempty label becomes a choice, up to 64 choices. Selecting the group writes `"Radio"` to `$part` and then runs the optional action. It reads the new value, so the text changes to **Inspecting Radio**. Without an action, the selection stays local. Use the same labels as buttons for keyboard input.

For independent toggles, pass the active labels as a fifth argument. This keeps the pressed states separate from the last shape you picked. The [Festival recording](../fixtures/streams/festival.jsonl) adds or removes a set from a schedule. Add Ember to see the conflict with Aster. Pick Aster to resolve it. A table follows the same selections.

### Motion

Choose **Race** or run `/race` in the terminal. **Pit now** shortens the orange car's lap from 4.9 to 3.7 seconds. The [example](../fixtures/streams/race.jsonl) uses sample projections. **Pause** and **Resume** control playback.

```text
root = Col([wheel, toggle])
$run = true
wheel = Motion(face, [{layer:1, effect:"orbit", durationMs:3000}], $run)
face = Svg([Circle(90,90,70,"none","muted",2), Circle(90,20,9,"chart1")], "0 0 180 180", "Orbit", 180)
toggle = Button($run ? "Pause" : "Resume", @Set($run, $run == false))
```

Track numbers start at zero and follow the order of the top-level SVG shapes and groups. The first circle stays still. The second circles the center of the viewBox every three seconds. Use `pulse` to fade out and back in. The renderer accepts up to 32 tracks and clamps each cycle to 400–60,000 ms.

Exact plays keyframes on the graphical host after streaming finishes. The host pauses them for reduced motion. If you change a cycle time, pass `now: () => performance.now()` to `createOpenUIBridge` so the layer keeps its position. The terminal samples the drawing every 100 ms while it plays. Neither path sends another model request.

## Terminal

Run `mise run build:terminal` and then `apps/terminal/target/host-dev/openui-terminal /airport`. Tab moves focus. Enter activates the focused control. Choose **Zoom** to inspect a 2× raster, move with **Left**, **Right**, **Up** and **Down**, then choose **Fit**. The marker buttons write the same values as the graphical pins.

For a custom host, import `OpenUITerminalRenderer` from `openui-exact/terminal`. The [terminal app](../apps/terminal/terminal.contract) sends presses and edits to a [Bun worker](../apps/terminal/worker.ts) that returns updated snapshots. It uses the same OpenUI program as the GUI.

## Tools and errors

Pass a `tools` function to `createOpenUIBridge` to answer queries and mutations. The [demo](../apps/demo/app.ts) forwards them to its server. Check `ui.loading` for pending queries, `ui.errors` for parse and tool errors, and the action acknowledgment's `ok` and `error` fields for failed actions. Call `bridge.forget(id)` when the app discards a reply.
