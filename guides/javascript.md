# JavaScript and WebAssembly

You don't need to write any JavaScript for a Maratus project, and neither Node
nor npm is required. This guide is about features for which a script in the
browser is necessary, such as an interactive figure, an editor or a package from
npm.

## Scripts without a build step

Each file in `public` is served under the same name, so `public/clock.js` is at
`/clock.js`. Load it in a Markdown file or in a layout:

```html skip
<script type="module" src="/clock.js"></script>
```

In a site with a program, the files of another folder can be published with a
content hash in their names, as described in
[maratus/assets](../src/maratus/assets.cinch). They can be scripts, as long as
these don't import each other. To run code when an element of a live page is
added, updated or removed, use a [hook](live-application.md#javascript-hooks).

## Using Vite

Use [Vite](https://vite.dev/) to bundle TypeScript, Svelte, Vue and packages
from npm. With a plugin, Cinch modules can also be compiled for the browser.
Node and a package manager such as pnpm are required for this. Put the files for
Vite in a separate folder, so that the rest of the project can be built without
them.

The linker `wasm-ld` is also required for the plugin. On Ubuntu, it's in the
package `lld`. On macOS, install it with `brew install llvm lld`, together with
a version of Clang that supports WebAssembly.

```sh
maratus new garden
cd garden
mkdir client
cd client
pnpm add --save-dev vite@8 "vite-plugin-cinch@link:$MARATUS_HOME/packages/vite-plugin-cinch"
cd ..
```

```js title="client/vite.config.mjs"
import cinch from "vite-plugin-cinch";

export default {
  base: "/client/",
  plugins: [cinch()],
  build: {
    outDir: "../public/client",
    emptyOutDir: true,
    rolldownOptions: { input: "ground.js", output: { entryFileNames: "[name].js" } },
  },
};
```

The output is written to `public/client`, which is part of the site.

## Cinch in the browser

This module is a simulation of how the ground freezes. For every hour, the
temperature of each layer is mixed with those of the layers above and below:

```cinch title="client/soil.cinch"
-- The temperature of the ground at each depth when it freezes from the top.
import browser/memory (F32Array, Floats, after, allocate, f32-array, read, release, write)
import data/machine

-- | The temperature of each layer of 10 cm, from the top, after this many hours at a constant
-- air temperature. The ground starts at 10 degrees.
ground: (layers: I32) -> (air: F32) -> (hours: I32) -> [Global, IO] F32Array
ground layers air hours = do
  release ()
  let count = i32-to-i64 layers
  start <- allocate count
  fill start count 0
  pass start count air (i32-to-i64 hours) 0
  f32-array start count

fill: Floats -> (count: I64) -> (at: I64) -> [IO] Unit
fill start count at = if at >= count then () else do
  write (after start at) 10.0
  fill start count (wrapping-add-i64 at 1)

pass: Floats -> (count: I64) -> (air: F32) -> (hours: I64) -> (hour: I64) -> [IO] Unit
pass start count air hours hour = if hour >= hours then () else do
  mix start count 0 air
  pass start count air hours (wrapping-add-i64 hour 1)

-- In an hour, about a fifth of the difference between two layers passes from one to the other.
-- `above` is the previous temperature of the layer above.
mix: Floats -> (count: I64) -> (at: I64) -> (above: F32) -> [IO] Unit
mix start count at above = if at >= count then () else do
  let next = wrapping-add-i64 at 1
  now <- read (after start at)
  below <- (if next < count then read (after start next) else 10.0)
  write (after start at) (add-f32 now (mul-f32 0.18 (add-f32 (sub-f32 above now) (sub-f32 below now))))
  mix start count next now

foreign export ccall "ground" ground: (layers: I32) -> (air: F32) -> (hours: I32) -> [Global, IO] F32Array
```

In JavaScript, import the module with the suffix `?wasm`. The result is
displayed in a custom element:

```js title="client/ground.js"
// <frozen-ground>: a slider for the days of frost, and the upper three metres of the ground.
import { load } from "./soil.cinch?wasm";

const layers = 30;

class FrozenGround extends HTMLElement {
  async connectedCallback() {
    const { instantiate } = await load();
    if (!this.isConnected) return;
    this.soil = instantiate();
    this.innerHTML = `
      <p><label>Days with −8 °C <input type="range" max="90" value="14"></label> <output></output></p>
      <canvas width="1" height="${layers}" style="width: 100%; height: 15rem"></canvas>`;
    this.oninput = this.draw;
    this.draw();
  }

  draw() {
    const days = this.querySelector("input").valueAsNumber;
    const { view } = this.soil.ground(layers, -8, days * 24);
    const pen = this.querySelector("canvas").getContext("2d");
    view.forEach((degrees, layer) => {
      const [colour, light] = degrees < 0 ? ["205 55%", 62] : ["28 35%", 48];
      pen.fillStyle = `hsl(${colour} ${light - 3 * degrees}%)`;
      pen.fillRect(0, layer, 1, 1);
    });
    const depth = view.filter((degrees) => degrees < 0).length * 10;
    this.querySelector("output").value = `After ${days} days, the frost is ${depth} cm deep.`;
  }

  disconnectedCallback() {
    this.soil?.dispose();
  }
}

customElements.define("frozen-ground", FrozenGround);
```

Use the element in a post. The text inside it is the fallback for readers
without JavaScript or WebAssembly:

```markdown title="content/posts/frost.md"
---
title: Frost in the ground
date: 2026-07-04
---

The ground freezes from the top, and slowly.

<frozen-ground>

After two weeks with −8 °C, the frost is about 60 cm deep.

</frozen-ground>

<script type="module" src="/client/ground.js"></script>
```

```sh
cd client
pnpm exec vite build
cd ..
maratus dev
```

The slider is now on the page `http://localhost:4000/posts/frost/`.

- Functions are exported to JavaScript with `foreign export`. The arguments and
  the result can be numbers, with a `bigint` for 64-bit integers, or an
  `F32Array`. The `view` of an `F32Array` is a `Float32Array` on the memory of
  the module. Nothing is copied, so read `view` again after each call, and copy
  any data that you want to keep.
- There is no heap in a module for the browser. Strings, lists, tuples and
  lambdas aren't available, and `#[repr(value)]` is required for records. Store
  data that has to last from one call to the next in blocks from
  `browser/memory`, and free all of them with `release`. Heap allocation in a
  function is a build error, and the name of the function is in the message.
- Each call of `instantiate` returns a new instance with separate memory, so no
  state is shared between two elements on a page. Free the memory with
  `dispose`.

Everything else about the plugin is in the
[README](../packages/vite-plugin-cinch/README.md), including types for
TypeScript and native tests of a module.

## Rebuilding after a change

Run this command in the folder `client` to rebuild the output after each change:

```sh skip
pnpm exec vite build --watch
```

If `maratus dev` is running in another terminal, the page is then reloaded. A
change in `soil.cinch` appears on the open page within a few seconds.

## In a site with a program

In a site with a program, you can use hashed file names from Vite, so that
browsers can cache the files indefinitely. Set `build.manifest` in the settings
of Vite, so that a list of the files is written too. This manifest is read from
the output folder with [maratus/vite](../src/maratus/vite.cinch). In this
example, the output folder is `place`, and the addresses of the files start with
`/client/`:

```cinch
      built <- vite/bundle "/client/" place
```

`outputs built` returns the files for the site. `script "site.ts" built` returns
the tags for the head of a page, including those for the styles and imports of
the script. If the script isn't in the manifest, the build fails. To add these
tags to every page, [change the HTML](site-with-a-program.md#changing-the-html)
in `src/layout.cinch`.

Components of Svelte and Vue can also be rendered to HTML during the build, so
that they're visible before any script has run. Write the HTML to a file, such
as JSON, with a script in the client folder, and read this file in the program
of the site.

## On a live page

Changes that were made by a script inside an element are overwritten by the next
update from the server. To use a custom element such as the one above on a live
page, exclude it from updates with `phx-update="ignore"`. To exchange data
between the element and the server, use a
[hook](live-application.md#javascript-hooks).

If there is a content security policy for your pages, `'wasm-unsafe-eval'` is
required in `script-src` for WebAssembly.
