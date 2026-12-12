# Add OpenUI to an expo/exact app

[OpenUI Lang](https://www.openui.com/docs/openui-lang/renderer) describes the interface a model wants to display. The TypeScript bridge reads each chunk of the reply. The Contract renderer updates the controls on screen. When someone taps a control, the bridge updates local state and sends the new values back to the renderer.

## Try it

In the [playground](https://gabimoncha.github.io/openui-exact/), choose **Airport**, switch to **Train**, then select **Jamaica**. The arrival moves from 6:08 pm to 5:50 pm and the stop shows the AirTrain transfer. Choose **View OpenUI Lang** and **Replay** to see the [recorded reply](../fixtures/streams/airport.jsonl) arrive in chunks.

## Install

Start with an [Exact app](https://github.com/expo/exact#quick-start). We tested this package with [Exact `37fa099`](https://github.com/expo/exact/commit/37fa099e4671f36d36feae791e67a189c08c5390). Exact compiles your Contract files and the package's views together.

Run this in your app directory.

```sh
bun add openui-exact@0.2.0
```

You can also install the [same package archive](https://gabimoncha.github.io/openui-exact/openui-exact-0.2.0.tgz) with `bun add` and its URL.

Upgrading from 0.1.x? Change both app imports to `openui-exact/renderer`. Keep `openui-exact` as a direct dependency so Exact can load its map views. Server code can still import `openui-exact`. Rebuild native apps after installing. For Android, run `bun exact.mjs android --write-locks --no-install` once and review the Gradle dependency changes.

## Connect your app

The example uses a recorded dashboard. To run its replay server on your computer, follow the [local demo instructions](../README.md#run-the-demo-locally). If you already have a server, change the stream URL in `app.contract` and the origin in `grants` in `app.ts`.

In `app.contract`, read the stream, pass the text to the bridge and send control events back to it.

```text
use OpenUIRenderer, OpenUIView, OpenUIStream, OpenUIAck, kind from "openui-exact/renderer"

routes nav
  home "/"

component App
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
import { createOpenUIBridge, defaultLibrary } from 'openui-exact/renderer';
import type { Answer, Sources } from './app.contract.d.ts';

export const grants = 'net.fetch http://127.0.0.1:4350';
// Allow up to 400 ms for long replies on slower native devices.
export const turnBudgets = { openuiView: 400, openuiAct: 400 } as const;

const bridge = createOpenUIBridge({ library: defaultLibrary, now: () => performance.now() });
const sources: Sources = { ...bridge.sources };
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
```

Exact creates `exact.mjs` when you create an app. Leave the replay server running. In your app directory, build the web version and serve it on a separate port.

```sh
bun exact.mjs web-build --out dist
bun exact.mjs serve dist --port 3000
```

## Stream your own replies

Use the [same library](components.md) on your server and in the app. On the server, pass the result of `generatePrompt(defaultLibrary)` as the model's system prompt. See the [prompt guide](prompting.md).

Send the reply as `text/event-stream`. Each message carries one JSON object with the next piece of text in `t`. End each event with a blank line. The final `end` event enables the controls.

```text
data: {"t":"root = Col(["}

data: {"t":"Title(\"Harbor\")])"}

event: end
data:

```

`openuiStream(url, run)` adds `run` to the URL. Change it to start a new stream. A value of zero skips the request. If the connection closes before `end`, check `program.error`.

Give each reply a unique ID. Use the same ID in `openuiView` and `openuiAct`. When you switch replies, a resource can briefly hold the previous reply. The [demo](../apps/demo/app.contract) uses `current(program)` to check that the text belongs to the new request.

### Without a server

The [playground](playground/app.ts) feeds recorded chunks directly to the bridge. Pass the accumulated text on each call. Set the last argument to `true` when the stream ends.

```ts
const partial = bridge.view('trip', 'root = Col([Title("Harbor")', false);
const ready = bridge.view('trip', 'root = Col([Title("Harbor")])', true);
```

### Multiple replies

`OpenUIRenderer` runs the clock for one reply. In a Contract `for` loop, use `OpenUIReply` and run the clock in the parent. Call `edit("", "tick")` every second while `ui.ticking` and `edit("", "refresh")` every 100 ms while `ui.loading`. The [demo](../apps/demo/app.contract) shows both tasks.

## Actions and forms

Controls become active when the reply finishes. A selection updates a bound variable locally. The bridge evaluates dependent expressions and returns the new snapshot. A button can run `@Set`, ask the assistant a question with `@ToAssistant`, or call a tool with `@Run`. Handle outgoing requests in `ui.events`. A named form checks its fields before it sends values.

### Map

Choose **Airport** in the [playground](https://gabimoncha.github.io/openui-exact/). Switch to **Train** to replace the orange road route with the blue rail route. Select **Jamaica** on the map or below it to see the AirTrain transfer. Drag to pan, pinch or press **+** to zoom, and press **Fit** to see the whole trip.

```text
root = Col([trip, Text($stop)])
$stop = "Penn"
trip = Map($stop, [{label:"Penn",lat:40.7506,lon:-73.9935},{label:"JFK",lat:40.6447,lon:-73.7822}])
```

A tap on JFK sets `$stop` to `"JFK"`. Supply up to 64 unique stop labels and coordinates in decimal degrees. For a line, pass a third argument with 2 to 2,048 **[longitude, latitude]** pairs and a fourth argument of `"road"` or `"rail"`. Use a routing service to supply the points. The component draws the path you supply. It skips invalid markers and omits the whole line if any point is invalid.

Version 0.2 replaces the SVG and pixel coordinates in `Map` with geographic coordinates. For diagrams, use `InteractiveSvg`. The terminal projects the route and stops onto a text grid. Use Tab and Enter to select a stop, zoom, pan or fit.

Apple devices use MapKit. Web and Android use MapLibre with [OpenFreeMap](https://openfreemap.org/), [OpenMapTiles](https://openmaptiles.org/) and [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Map providers receive network requests for the visible area. The map does not read the user's location. The web view requires WebGL 2, local scripts, styles and a worker from your site, and HTTPS access to `tiles.openfreemap.org`. Keep the provider credits visible.

The [Airport recording](../fixtures/streams/airport.jsonl) uses a sample [OSRM](https://project-osrm.org/) road route based on OpenStreetMap data. The rail path, times and fares illustrate the interaction. They are unsuitable for navigation.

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

For independent toggles, pass the active labels as a fifth argument. This keeps the pressed states separate from the last shape you picked. The [Festival recording](../fixtures/streams/festival.jsonl) adds or removes a set from a schedule. Add Ember to see the conflict with Aster. Remove Aster to clear the clash. A table follows the same selections.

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

In a clone of this repo, run `bun run build:terminal` and then `apps/terminal/target/host-dev/openui-terminal /airport`. Tab moves focus. Enter activates the focused control. Choose **Zoom** to inspect a 2× raster, move with **Left**, **Right**, **Up** and **Down**, then choose **Fit**. The marker buttons write the same values as the graphical pins.

For a custom host, import `OpenUITerminalRenderer` from `openui-exact/terminal`. The [terminal app](../apps/terminal/terminal.contract) sends presses and edits to a [Bun worker](../apps/terminal/worker.ts) that returns updated snapshots. It uses the same OpenUI program as the GUI.

## Custom components

`extendLibrary` adds components to the model's vocabulary. A new container can use the built-in container view. A new leaf needs a Contract view in the renderer and a regenerated view list. Without that view, the renderer shows a placeholder. See the [demo's Note adapter](../apps/demo/app.ts) and the [component guide](../docs/agents/architecture.md).

## Tools and errors

Pass a `tools` function to `createOpenUIBridge` to answer queries and mutations. The [demo](../apps/demo/app.ts) forwards them to its server. Check `ui.loading` for pending queries, `ui.errors` for parse and tool errors, and the action acknowledgment's `ok` and `error` fields for failed actions. Call `bridge.forget(id)` when the app discards a reply.

See [known gaps and upstream fixes](../README.md#known-gaps) for platform limits.
