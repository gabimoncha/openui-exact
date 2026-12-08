# openui-exact

An [OpenUI Lang](https://www.openui.com/docs/openui-lang/syntax) renderer for [Expo Exact](https://github.com/expo/exact). It renders streamed OpenUI Lang as native UI on every Exact host.

## Quickstart (web, no API key)

Needs [Bun](https://bun.sh) 1.4.2 or later and [rustup](https://rustup.rs) (Exact builds its Contract compiler from source).

```sh
git clone https://github.com/gabimoncha/openui-exact.git && cd openui-exact
bun run setup:web   # clones Exact at the pinned commit, installs, builds
bun run dev         # prints: openui-exact dev ready: http://127.0.0.1:8765/
```

Open the URL and press Stream: a recorded reply renders as it arrives.

`bun run test` runs the tests (first `bun run setup:web --browser` for the test browser), `bun run check` the static checks, and `bun run prompt` prints the system prompt for the fixtures library.
