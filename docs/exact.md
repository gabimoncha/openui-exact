# Add OpenUI to an expo/exact app

Render streamed [OpenUI Lang](https://www.openui.com/docs/openui-lang/syntax) as native controls in an [Exact](https://github.com/expo/exact) app.

A TypeScript bridge parses each chunk of the reply and keeps its state. Contract views draw the result on the web, iOS, macOS, Android and the terminal. When someone taps a control, the bridge updates the bound `$variables` and redraws the reply without another model call.

For Windows and Linux, try the [desktop tests from source](../README.md#windows-and-linux). The desktop route diagram is newer than the 0.2.0 release.

## Try it

In the [playground](https://gabimoncha.github.io/openui-exact/), choose **Airport**, switch to **Train**, then select **Jamaica**. The arrival moves from 6:08 pm to 5:50 pm and the stop shows the AirTrain transfer. Choose **View OpenUI Lang** and **Replay** to see the [recorded reply](../fixtures/streams/airport.jsonl) arrive in chunks.

## Install

Start with an [Exact app](https://github.com/expo/exact#quick-start). Exact has no packaged release yet. We tested this package with [Exact `37fa099`](https://github.com/expo/exact/commit/37fa099e4671f36d36feae791e67a189c08c5390).

In your app directory, run:

```sh
bun add openui-exact@0.2.0
```

You can also pass the URL of the [package archive](https://gabimoncha.github.io/openui-exact/openui-exact-0.2.0.tgz) to `bun add`.

Exact compiles your Contract files and the package's views together. Keep `openui-exact` as a direct dependency of the app so Exact finds them.

Upgrading from 0.1.x? Change both app imports to `openui-exact/renderer`. Server code can still import `openui-exact`. Rebuild native apps after installing. For Android, run `bun exact.mjs android --write-locks --no-install` once and review the Gradle dependency changes.

## Connect your app

This example streams a fixed reply from a local server, so you can check the app before you add a model. The reply is a plan picker: the total updates as you change the plan or the seats, and **Order** sends a message back to the app.

### 1. Serve a reply

Save the reply as `reply.oui`:

```text
root = Col([title, plan, seats, total, order])
title = Title("Choose a plan", "lg")
plan = SegmentedControl($plan, [{value: "solo", label: "Solo $8"}, {value: "team", label: "Team $12"}])
seats = Slider($seats, 1, 50, 1, "Seats")
total = Title(@Format(($plan == "team" ? 12 : 8) * $seats, "currency") + " a month", "2xl")
order = Button("Order", @ToAssistant("Order " + $seats + " " + $plan + " seats"))
$plan = "team"
$seats = 5
```

Save this as `reply-server.ts`. Exact reserves `server.ts` for its app server. This example sends 24 characters every 50 ms as server-sent events.

```ts
const program = await Bun.file('reply.oui').text();
// The origin `exact.mjs serve` uses below. Native hosts send no Origin header.
const cors = { 'access-control-allow-origin': 'http://127.0.0.1:3000' };

Bun.serve({
  hostname: '127.0.0.1',
  port: 4350,
  fetch(request) {
    if (new URL(request.url).pathname !== '/stream') return new Response('Not found', { status: 404 });
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      async start(controller) {
        for (let i = 0; i < program.length; i += 24) {
          const t = program.slice(i, i + 24);
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ t })}\n\n`));
          await Bun.sleep(50);
        }
        controller.enqueue(encoder.encode('event: end\ndata:\n\n'));
        controller.close();
      },
    });
    return new Response(body, { headers: { ...cors, 'content-type': 'text/event-stream' } });
  },
});
```

Run `bun reply-server.ts` and leave it running.

### 2. Render the stream

In `app.contract`, read the stream, pass its text to the bridge, and send presses and edits back:

```text
use OpenUIRenderer, OpenUIView, OpenUIStream, OpenUIAck, kind from "openui-exact/renderer"

routes nav
  home "/"

component App
  resource program = openuiStream("http://127.0.0.1:4350/stream", 1) as shape OpenUIStream
  resource ui = openuiView("m1", program.text, program.done, "") as shape OpenUIView
  mutation acted as shape OpenUIAck queue refreshes ui
  derive sent = ui.events.filter(e => e.type == "continue_conversation")
  action press(id: string)
    send acted = openuiAct("m1", id, kind("press"), "")
  action edit(id: string, value: string)
    send acted = openuiAct("m1", id, kind("edit"), value)
  view
    column gap=12 padding=16
      OpenUIRenderer(ui=ui, press=press, edit=edit)
      for e in sent key=e.seq
        text `Sent: ${e.message}`
```

- `openuiStream(url, run)` reads the server-sent events. `program.text` is the reply so far and `program.done` turns true at the `end` event.
- `openuiView` returns the snapshot of reply `"m1"` for that text. The controls draw as their statements arrive and become active when the reply ends.
- `press` and `edit` run through `openuiAct`. `refreshes ui` redraws the reply with the new state.
- `ui.events` collects what the reply asks of your app. Here, **Order** adds a `continue_conversation` event.

### 3. Connect the bridge

In `app.ts`, create one bridge and expose its sources to Contract:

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

`grants` lets the app fetch from your server. Change it and the stream URL together.

### 4. Run it

Exact creates `exact.mjs` when you create an app. In your app directory, build the web version and serve it:

```sh
bun exact.mjs web-build --out dist
bun exact.mjs serve dist --port 3000
```

Open `http://127.0.0.1:3000/`. The total reads **$60.00 a month**. Choose **Solo**, drag **Seats** to 10, and it reads **$80.00 a month**. Press **Order** and the app shows **Sent: Order 10 solo seats**. No request reaches the server after the stream ends.

To run the repository's demo with recorded replies instead, follow the [local demo instructions](../README.md#run-the-demo-locally).

## Stream your own replies

Use the [same library](components.md) on your server and in the app. Generate the system prompt from it, call your model, and forward each piece of text as one event. This server uses the [OpenAI SDK](https://github.com/openai/openai-node) (`bun add openai`) and reads `OPENAI_API_KEY`:

```ts
import OpenAI from 'openai';
import { defaultLibrary, generatePrompt } from 'openui-exact';

// bindings adds $variables, @Set and the data functions to the prompt.
const system = generatePrompt(defaultLibrary, { bindings: true });
const client = new OpenAI();
const cors = { 'access-control-allow-origin': 'http://127.0.0.1:3000' };

Bun.serve({
  hostname: '127.0.0.1',
  port: 4350,
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/stream') return new Response('Not found', { status: 404 });
    const prompt = url.searchParams.get('q') ?? 'Help me choose a plan';
    const encoder = new TextEncoder();
    const send = (controller: ReadableStreamDefaultController, text: string) =>
      controller.enqueue(encoder.encode(text));
    const body = new ReadableStream({
      async start(controller) {
        try {
          const stream = await client.chat.completions.create({
            model: 'gpt-5-mini',
            stream: true,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: prompt },
            ],
          });
          for await (const chunk of stream) {
            const t = chunk.choices[0]?.delta?.content;
            if (t) send(controller, `data: ${JSON.stringify({ t })}\n\n`);
          }
          send(controller, 'event: end\ndata:\n\n');
        } catch {
          send(controller, `event: error\ndata: ${JSON.stringify({ message: 'the model call failed' })}\n\n`);
        }
        controller.close();
      },
    });
    return new Response(body, { headers: { ...cors, 'content-type': 'text/event-stream' } });
  },
});
```

The app reads this format:

- Each `data:` event carries one JSON object whose `t` field is the next piece of text. End each event with a blank line.
- `event: end` marks the end of the reply and enables the controls.
- `event: error` with `{"message": "…"}` stops the reply. The message appears in `program.error`. A connection that closes before `end` reads as `interrupted`.

The [prompt guide](prompting.md) covers prompt options and checking what the model wrote. The demo's [live proxy](../apps/server/live.ts) is a fuller server for any OpenAI-compatible API.

### Several turns

`openuiStream(url, run)` appends `run` to the URL. Change `run` to start a new request. A value of zero sends no request.

Give each reply a unique ID, and use the same ID in `openuiView` and `openuiAct`. When you switch replies, a resource can briefly hold the previous reply. The [demo](../apps/demo/app.contract) uses `current(program)` to check that the text belongs to the new request, and turns each `continue_conversation` event into the next user turn.

### Without a server

The [playground](playground/app.ts) feeds recorded chunks directly to the bridge. Pass the accumulated text on each call. Set the third argument to `true` when the stream ends.

```ts
const partial = bridge.view('trip', 'root = Col([Title("Harbor")', false);
const ready = bridge.view('trip', 'root = Col([Title("Harbor")])', true);
```

### Multiple replies

`OpenUIRenderer` runs the clock for one reply. In a Contract `for` loop, use `OpenUIReply` and run the clock in the parent. Call `edit("", "tick")` every second while `ui.ticking` and `edit("", "refresh")` every 100 ms while `ui.loading`. The [demo](../apps/demo/app.contract) shows both tasks.

## Actions and forms

Controls become active when the reply finishes. A control bound to a `$variable` updates it locally. The bridge evaluates every expression that reads it and returns the new snapshot.

A button runs one or more steps:

| Step           | What happens                                                | Where it shows up                                |
| -------------- | ----------------------------------------------------------- | ------------------------------------------------ |
| `@Set`         | Writes a `$variable`.                                       | The next snapshot.                               |
| `@Reset`       | Restores `$variables` to their declared values.             | The next snapshot.                               |
| `@ToAssistant` | Asks the assistant a question.                              | `ui.events`, type `continue_conversation`.       |
| `@OpenUrl`     | Asks your app to open a link.                               | `ui.events`, type `open_url`, `url` in `params`. |
| `@Run`         | Runs a `Query` or `Mutation` through your `tools` function. | The query's results in the next snapshot.        |

Each event has a `seq`, the `node` that sent it, and `message`. `params` and `formState` are JSON. Send `message` as the next user turn, with `formState` when you want the model to see the values.

A `Form` checks the rules of its fields before a button inside it sends. A field that fails shows its error, and the press returns `ok: false` without adding an event.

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

On Windows and Linux, the source build draws the supplied route and stops without street tiles. Select a stop, zoom in or out, or press **Fit** to see the full route.

The [Airport recording](../fixtures/streams/airport.jsonl) uses a sample [OSRM](https://project-osrm.org/) road route based on OpenStreetMap data. The rail path, times and fares illustrate the interaction. They are unsuitable for navigation.

### Interactive SVG

Choose **Orbit** in the playground or run the terminal with `/orbit`. Pick the radio dish and press **+5 W**. The [spacecraft](../fixtures/streams/orbit.jsonl) now assigns 30 W to the radio and keeps 15 W in reserve.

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

Choose **Race** in the playground or run `/race` in the terminal. **Pit now** shortens the orange car's lap from 4.9 to 3.7 seconds. The [example](../fixtures/streams/race.jsonl) uses sample projections. **Pause** and **Resume** control playback.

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

`extendLibrary` adds components to the model's vocabulary. Generate the prompt from the extended library so the model sees them. A new container can use the built-in container view. A new leaf needs a Contract view in the renderer and a regenerated view list. Without that view, the renderer shows a placeholder. See the [demo's Note adapter](../apps/demo/app.ts) and the [architecture guide](../docs/agents/architecture.md).

## Tools and errors

Pass a `tools` function to `createOpenUIBridge` to answer queries and mutations. It receives the tool name and its arguments and returns a promise of the result. The [demo](../apps/demo/app.ts) forwards each call to its server. Check `ui.loading` for pending queries, `ui.errors` for parse and tool errors, and the action acknowledgment's `ok` and `error` fields for failed actions. Call `bridge.forget(id)` when the app discards a reply.

See [known gaps and upstream fixes](../README.md#known-gaps) for platform limits.

## Next steps

- **Write better prompts:** the [prompt guide](prompting.md) covers prompt options and linting model output.
- **Pick components:** the [component reference](components.md) lists every component in the default library.
- **Learn the language:** OpenUI's guides to [reactive state](https://www.openui.com/docs/openui-lang/reactive-state), [actions](https://www.openui.com/docs/openui-lang/actions) and [queries and mutations](https://www.openui.com/docs/openui-lang/queries-mutations).
