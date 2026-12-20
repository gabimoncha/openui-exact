# OpenUI for expo/exact

Stream [OpenUI Lang](https://www.openui.com/docs/openui-lang/syntax) into an [expo/exact](https://github.com/expo/exact) app. The TypeScript bridge reads each chunk. Contract views render the reply on the web, iOS, iPadOS, macOS, Android, Windows, Linux and the terminal.

[Try the playground](https://gabimoncha.github.io/openui-exact/) without an API key. Choose **Airport**, switch to **Train** and pick **Jamaica** to see the transfer.

## Install

Run this in your Exact app.

```sh
bun add openui-exact@0.2.1
```

In Exact, import `openui-exact/renderer` in both Contract and TypeScript. Version 0.2 replaces the SVG input to [Map](https://gabimoncha.github.io/openui-exact/exact.html#map) with geographic coordinates. The map uses MapKit on Apple devices and MapLibre on Android and the web.

Starting with 0.2.1, Windows and Linux draw the route with selectable stops and zoom controls. These hosts use a diagram without street tiles. See the [desktop tests](https://github.com/gabimoncha/openui-exact#windows-and-linux) for coverage.

Follow the [integration guide](https://gabimoncha.github.io/openui-exact/exact.html#connect-your-app) for the complete Contract and TypeScript example. Use the same [component library](https://gabimoncha.github.io/openui-exact/components.html) when you [generate the system prompt](https://gabimoncha.github.io/openui-exact/prompting.html) on your server.

The [repository](https://github.com/gabimoncha/openui-exact) includes the demo apps, [compatibility results](https://github.com/gabimoncha/openui-exact#conformance) and [known gaps](https://github.com/gabimoncha/openui-exact#known-gaps).

## License

[MITNC-1.0](LICENSE) applies to the renderer. The same file includes the original MIT notice for the bundled OpenUI code.
