# Review checklist

Check what automated gates cannot catch before reporting done or reviewing a diff:

- **Streaming partial states.** Confirm controls stay disabled while streaming (including replacement edit patches) and no node ID changes or retires mid-stream.
- **Async races and epochs.** Trace what happens if a stream resets, switches base, starts a streaming edit, or calls `forget()` while a mutation or tool promise is pending.
- **Host portability.** Keep `packages/openui-exact/src/` free of DOM, Node, or Hermes-missing APIs, and keep `components/core/helpers.contract` free of GUI views so both GUI and terminal compile.
- **Numeric and wire boundaries.** Guard every untrusted number with `Number.isFinite` and every external JSON or SSE frame with explicit validation and bounded output.
- **Cross-host parity.** When changing a component view or interaction, check both GUI (`components/<group>/`) and terminal (`components/terminal/`, `apps/terminal/`) plus semantic color roles across light, dark, and tvOS.
- **Secret hygiene.** Confirm error logs and client responses never echo API keys or raw upstream response bodies.
