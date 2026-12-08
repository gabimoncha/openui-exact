# Architecture and its seams

```
SSE text ──▶ openuiStream ──▶ openuiView(message, text, done, base)        app.ts (bridge)
                                │ parseMessage: strip ]]>openui: markers
                                │ lang-core streaming parser, then evaluate
                                │ flatten: breadth-first UINode rows + companion tables
                                ▼
                         OpenUIView snapshot ──▶ OpenUIRenderer ──▶ Level0 … Level11   Contract
press / edit ──▶ openuiAct (queued mutation) ──▶ runtime runs the action, refreshes `ui`
```

## The node table (`shapes.contract`, twin `src/schema.ts`)

These shapes, the library types and the adapters' prop reading are provisional and hand-written. W0 (Contracts) replaces them with code generated from one schema per library, plus schemas for the SSE messages, the recorded streams and the bridge interface. The entry points stay: `createOpenUIBridge`, `bridge.sources`, and `OpenUIRenderer`.

- `nodes` is breadth-first: node 0 is the root, and a node's children are the `childCount` rows from `childStart`. A level draws one parent's children with one slice.
- `UINode` holds structure and the common scalars (`label`, `secondary`, `variant`, `tone`, layout fields). Everything else goes in a companion table, `text`, `form`, `table`, `chart` or `svg`, at index `props`, named by `family`.
- Add a field at the end of a shape, in both files. `apps/demo/tools/seam-types.ts` fails `bun run check` when the two disagree.
- A node's `id` is its parent's id plus its component id (`root/order/row`), with `#n` for the nth use of one component among its siblings. Contract keys views by it, and a reference that arrives later never changes an id already drawn.
- A node's `testId` is `<message>:<component id>` only while that component id is unique on the page; a component used more than once takes `<message>:<id>`, so its bare testId stops working once a second use streams in.
- `perf.chunks` counts the times the program text, with marker lines stripped, changed: transport chunks that only carry a marker, or that arrive while one is held back, add nothing. A transport's own count is its stream resource's (`OpenUIStream.chunks`, which the demo shows).

## Components

1. Add the OpenUI component's adapter in the library (`src/library/<library>.ts`): `adapt` maps evaluated props to `node` fields, an optional `family` row, `children` for a container, and `form` for a form scope. Mark it `container` (drawn by the generic container of each level) or `control` (disabled while streaming; pressable when its `action` prop holds a plan).
2. For a non-container, add `components/<group>/<Type>.contract` declaring `component <Type>View`, with props drawn only from `n: UINode`, `ui: OpenUIView`, `press: action`, `edit: action`. Draw native tags, name colours and type by role (`no-tells` checks), and set `testId=n.testId`.
3. Run `bun run gen`: `tools/gen-levels.ts` registers every `<Type>View` and writes `levels.contract`. A container is drawn by the level template itself, so each level keeps exactly one call site of the next level.

Groups: `layout` and `text` (W3), `forms` (W4), `data` and `drawing` (W5), `core` (the fallback).

## Libraries

A library is `{ spec, adapters, functions }` (`src/library/types.ts`): the LibrarySpec JSON the model sees, an adapter per component, and the implementation of each spec function. `defineLibrary` checks that every component and function has one; `extendLibrary` follows prompt.md §2.8; `generatePrompt` is lang-core's `generateSystemPrompt`, byte for byte. Register a new library in `src/cli/prompt.ts` so `bun run prompt <name>` prints it.

## Bridge and runtime

- `createOpenUIBridge({ library, tools?, now? })` keeps one parser and one runtime per message id. `view` is pure with respect to its arguments plus the runtime state, and returns the previous snapshot object when nothing changed, so `revision` grows only on a change.
- Actions run in `runtime.run` at tap time, never while rendering: `@Set` evaluates its value then, `@ToAssistant`, `@OpenUrl` and custom actions append a host event. Presses are refused until the message's stream ends.
- `src/runtime/runtime.ts` (`OpenUIRuntime`) is the seam for Level 2: `$state`, form scopes, validation, Query and Mutation through `ToolProvider`, and refresh on Exact's clock belong there.
- With `base`, `view` treats the text as an edit patch: base's page shows while it streams, and the merged program after it ends.
