# openui-exact

An [OpenUI Lang](https://www.openui.com/docs/openui-lang/syntax) renderer for [Expo Exact](https://github.com/expo/exact). It parses OpenUI Lang while a model streams it and draws the reply as native UI on every Exact host: the DOM on the web, UIKit on iOS and iPadOS, AppKit on macOS, Material 3 on Android, and the terminal.

Expo Exact is not React Native. Its apps describe their UI in Contract, a typed language compiled ahead of time, and native Rust hosts draw it. This package holds Contract views (`index.contract`, `terminal.contract`) and a TypeScript bridge over [`@openuidev/lang-core`](https://www.npmjs.com/package/@openuidev/lang-core) for the app's data module. It imports no React and no DOM.

## Use it

See the [integration guide](https://github.com/gabimoncha/openui-exact/blob/main/docs/exact.md) for examples of interactive drawings and keyboard controls.

An app holds a resource that streams the text, a resource the bridge answers with the page, and a queued mutation for presses and edits. `app.contract`:

```text
use OpenUIRenderer, OpenUIView, OpenUIStream, OpenUIAck, kind from "openui-exact"

component Reply
  resource program = openuiStream("http://127.0.0.1:4350/stream?name=dashboard", 1) as shape OpenUIStream
  resource ui = openuiView("m1", program.text, program.done, "") as shape OpenUIView
  mutation acted as shape OpenUIAck queue refreshes ui
  action press(id: string)
    send acted = openuiAct("m1", id, kind("press"), "")
  action edit(id: string, value: string)
    send acted = openuiAct("m1", id, kind("edit"), value)
  view
    OpenUIRenderer(ui=ui, press=press, edit=edit)
```

`app.ts` answers those sources with a bridge over a library:

```ts
import { createOpenUIBridge, defaultLibrary } from 'openui-exact';
import type { Answer, Sources } from './app.contract.d.ts';

export const grants = 'net.fetch http://127.0.0.1:4350';
export const turnBudgets = { openuiView: 400, openuiAct: 400 } as const;

const bridge = createOpenUIBridge({ library: defaultLibrary });
const sources: Sources = { ...bridge.sources };
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
```

- `defaultLibrary` is OpenUI's Intelligent UI catalog; `fixturesLibrary` is the spec's 12 conformance components. `extendLibrary` adds your own.
- `generatePrompt(library)` writes the system prompt for a model.
- A chat that draws several replies in a `for` uses `OpenUIReply` and runs the clock in its root.

The [repository](https://github.com/gabimoncha/openui-exact) has the demo app, the full guide, and the conformance suite.

## License

MIT
