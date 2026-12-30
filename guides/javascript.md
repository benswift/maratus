# JavaScript and WebAssembly

A project needs no JavaScript of its own, and therefore neither Node nor npm.
This guide covers features that require a script in the browser, such as an
interactive figure, an editor or a package from npm.

## Scripts without a build step

A file in `public` keeps its name, so `public/clock.js` is served at
`/clock.js`. Load it in a Markdown file or in a layout:

```html skip
<script type="module" src="/clock.js"></script>
```

In a site with a program, [maratus/assets](../src/maratus/assets.cinch) can
publish the files of another folder with a content hash in their names,
including scripts that don't import others. On a live page, use a
[hook](live-application.md#javascript-hooks) to run code when an element is
added, updated or removed.

## Using Vite

[Vite](https://vite.dev/) bundles TypeScript, Svelte, Vue and packages from npm,
and compiles Cinch with a plugin. It needs Node and a package manager such as
pnpm. Keep it in a folder of its own, so that the rest of the project builds
without them. The plugin also needs `wasm-ld`, which is in Ubuntu's package
`lld`. On macOS, `brew install llvm lld` installs it and a version of Clang that
supports WebAssembly.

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

Vite writes its output to `public/client`, which is part of the site.

## Cinch in the browser

This module simulates how the ground freezes. For every hour, it mixes the
temperature of each layer with those of the layers above and below:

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

JavaScript imports the module with the suffix `?wasm`. A custom element displays
the result:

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

A post can use the element. The text inside it is the fallback for readers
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

`http://localhost:4000/posts/frost/` now displays the slider.

- `foreign export` exports a function to JavaScript. Its arguments and its
  result can be numbers, where 64-bit integers are a `bigint`, or an `F32Array`.
  The `view` of an `F32Array` is a `Float32Array` on the module's own memory.
  Nothing is copied, so read `view` again after each call, and copy any data
  that you need to keep.
- A module for the browser can't use Cinch's heap. It has no strings, lists,
  tuples or lambdas, and its records need `#[repr(value)]`. Data that has to
  last from one call to the next goes into blocks from `browser/memory`, and
  `release` frees all of them. If a function needs the heap, the build fails and
  names the function.
- Each call of `instantiate` creates an instance with its own memory, so two
  elements on a page don't share any state. `dispose` releases that memory.

The plugin's [README](../packages/vite-plugin-cinch/README.md) covers the rest,
including types for TypeScript and native tests of a module.

## Rebuilding after a change

In the folder `client`, this command rebuilds the output after each change.
`maratus dev` in another terminal then reloads the page:

```sh skip
pnpm exec vite build --watch
```

A change in `soil.cinch` appears in the open page within a few seconds.

## In a site with a program

A site with a program can use Vite's hashed file names, which browsers can cache
indefinitely. With `build.manifest` in its settings, Vite also writes a list of
its files. [maratus/vite](../src/maratus/vite.cinch) reads this manifest from
the output folder, `place` in this example, and gives the files addresses that
start with `/client/`:

```cinch
      built <- vite/bundle "/client/" place
```

`outputs built` returns the files for the site. `script "site.ts" built` returns
the tags for the head of a page, which load the script, its styles and its
imports. If the manifest doesn't contain the script, the build fails with an
error.

Svelte and Vue can also render HTML during the build, so that a component is
visible before any script runs. Render it into a file, such as JSON, with a
script in the client folder, and read that file in the site's program.

## On a live page

An update from the server would overwrite what a script has changed inside an
element. `phx-update="ignore"` excludes the element from updates, so a custom
element such as the one above also works on a live page. To exchange data
between the element and the server, use a
[hook](live-application.md#javascript-hooks).

If your pages have a content security policy, WebAssembly needs
`'wasm-unsafe-eval'` in its `script-src`.
