# JavaScript and WebAssembly

A project needs no JavaScript of its own, and then it needs no Node or npm
either. This guide is about the parts that only a browser can do, such as a
picture that follows a slider, an editor, or a package from npm.

## A script of your own

A file in `public` keeps its name on the site, so `public/clock.js` is at
`/clock.js`. This line in a Markdown file or in a layout loads it:

```html skip
<script type="module" src="/clock.js"></script>
```

A site with a program can keep the file in `assets` instead, as long as it
doesn't import others. Its name there changes with what's in it, and
`assets/address "clock.js"` gives the address. On a live page, a
[hook](live-application.md#what-belongs-to-the-browser) tells a script when its
element comes and goes.

## A folder for Vite

[Vite](https://vite.dev/) makes files for browsers from TypeScript, Svelte, Vue
and packages from npm, and with a plugin from Cinch too. It needs Node, and pnpm
or another package manager, so keep it in a folder of its own. Then the rest of
the project still needs neither. The plugin also needs `wasm-ld`, which Ubuntu
has in the package `lld`.

```sh
cinchweb new garden
cd garden
mkdir client
cd client
pnpm add --save-dev vite@8 "vite-plugin-cinch@link:$CINCHWEB_WORK/tools/vite-plugin-cinch"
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

What Vite makes goes into `public/client`, and so into the site.

## Cinch in the browser

This module works out how the ground freezes. It mixes the temperature of each
layer with the ones above and below, once for every hour:

```cinch title="client/soil.cinch"
-- How warm the ground is at each depth when it freezes from the top.
import browser/memory (F32Array, Floats, after, allocate, f32-array, read, release, write)
import data/machine

-- | The temperature of each layer of 10 cm, from the top, after so many hours with this
-- temperature in the air. The ground starts with 10 degrees.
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

-- In an hour, about a fifth of the difference between two layers passes from one to the
-- other. `above` is the last layer as it was before.
mix: Floats -> (count: I64) -> (at: I64) -> (above: F32) -> [IO] Unit
mix start count at above = if at >= count then () else do
  let next = wrapping-add-i64 at 1
  now <- read (after start at)
  below <- (if next < count then read (after start next) else 10.0)
  write (after start at) (add-f32 now (mul-f32 0.18 (add-f32 (sub-f32 above now) (sub-f32 below now))))
  mix start count next now

foreign export ccall "ground" ground: (layers: I32) -> (air: F32) -> (hours: I32) -> [Global, IO] F32Array
```

JavaScript imports it with `?wasm` at the end. An element of its own shows the
result:

```js title="client/ground.js"
// <frozen-ground>: a slider for the days of frost, and the ground below, three metres deep.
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

A post can use the element. Readers without JavaScript see the text in it, and
so do those whose browser can't run WebAssembly:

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
cinchweb dev
```

`http://localhost:4000/posts/frost/` has the slider now. The module has 1.3 kB.

- `foreign export` gives a function to JavaScript. Numbers can cross, and those
  with 64 bits come as a `bigint`. So can `F32Array`, whose `view` is a
  `Float32Array` on the module's own memory. Nothing is copied, so read `view`
  again after each call, and copy what has to last
- a module in the browser can't use Cinch's heap. So it has no strings, lists,
  tuples or lambdas, and a record needs `#[repr(value)]`. What it keeps goes into
  blocks from `browser/memory`, and `release` gives all of them back. If
  something needs the heap, the build stops and names the function
- each `instantiate` has a memory of its own, so two elements on a page don't
  share anything. `dispose` lets go of it

The plugin's [README](../../tools/vite-plugin-cinch/README.md) has the rest,
such as the types for TypeScript and native tests of a module. The light on the
pictures of the pilot benswift.me is a
[larger module](../../pilots/benswift.me/client/typed-art/radiance.cinch), with
[measurements](../../pilots/benswift.me/client/MEASUREMENTS.md) beside the same
in TypeScript.

## While you work on it

Vite can make the files again after each change. `cinchweb dev` in another
terminal then loads the page again:

```sh skip
pnpm exec vite build --watch
```

A change in `soil.cinch` is in the open page after about three seconds.

## In a site with a program

There, Vite can put a hash into every name, so that browsers may keep the files.
With `build.manifest` in its settings, it writes a list of them, and
[cinchweb/vite](../src/cinchweb/vite.cinch) reads that. The pilot does it like
this:

```cinch
  bundle <- vite/bundle "/_client/" (under folder "_client")
```

`outputs bundle` are the files for the site. `script "site.ts" bundle` gives the
tags for the head of a page: the script, its styles, and what it imports. If
Vite hasn't made such a file, that's a problem like any other, and the build
says so.

Svelte and Vue can also write their HTML while the site is built. The pilot does
that, so people see its Svelte components before any script runs. Its
[README](../../pilots/benswift.me/client/README.md) says how.

## On a live page

The server's changes would undo what a script does inside an element. With
`phx-update="ignore"`, they leave it out. A custom element such as the one above
then works on a live page as it is. If the server has to tell it something, or
the other way round, use a [hook](live-application.md#what-belongs-to-the-browser).

If your pages have a content security policy, WebAssembly needs
`'wasm-unsafe-eval'` in its `script-src`.
