# Cinch modules in the browser

A Vite plugin that compiles Cinch to WebAssembly.

```ts
import { load } from "./radiance.cinch?wasm";

const { instantiate } = await load();
const radiance = instantiate();
const field = radiance.create(64, 36, 1);
```

It needs `CINCH_HOME`, the folder of the Cinch compiler's checkout, and Clang
and `wasm-ld` from LLVM 21 or newer. It finds those two beside `CINCH_HOME` or
on the `PATH`, and `CINCH_CLANG` and `CINCH_WASM_LD` can say where else they
are. On macOS, Apple's Clang can't make WebAssembly, and `brew install llvm lld`
gets both.

```js
// vite.config.mjs
import cinch from "vite-plugin-cinch";

export default { plugins: [cinch({ folders: ["shared"] })] };
```

A module's imports are beside it, in `folders`, in this plugin's own `cinch/`,
or in the compiler's library. An edit to any of them compiles the module again.
A production build has the module as an asset with a hash in its name.

## Writing a module

`foreign export` gives a function to JavaScript, under the name in quotes:

```cinch
-- | How bright a pixel is at `x`.
brightness: (field: Field) -> (x: I32) -> [IO] F32

foreign export ccall "brightness" brightness: Field -> I32 -> [IO] F32
```

These types can cross: `I32`, `U32`, `F32` and `F64` are a `number`, `I64` and
`U64` a `bigint`, and `Unit` nothing. `browser/memory` has two more. `Handle` is
a block of memory that JavaScript keeps and passes back, and `F32Array` is
numbers that JavaScript can read and write where they are. A `type` for a
handle, such as `type Field = Handle`, is a type of its own in TypeScript.

Cinch's runtime doesn't compile for WebAssembly, and it would reserve 256 MB if
it did. So a browser module can't use the heap, and the plugin checks the
finished binary for that. The error names the function:

- numbers, records with `#[repr(value)]` and constructors without fields are
  fine
- lambdas, tuples, lists, strings and other records are on the heap. So is a
  function with effects and no parameter, which can take a `Unit`
- what has to last from one call to the next goes in blocks from
  `browser/memory`. They stay where they are until `release` gives them all back
- `browser/lanes` works on four numbers at a time

Some of the library needs the heap too, such as `log-f64` and `pow-f64`. The
error says so, with the line that calls it.

A module can't call JavaScript or C. One that starts with
`#![meta(server-only)]` is an error in a browser, and so are the library's
modules for files, sockets and processes. The message has the chain of imports.

## Using it

`load` fetches and compiles the module once for the page. Every `instantiate`
gives a copy with its own memory.

Numbers come as an object with a `view`, a `Float32Array` in the module's
memory. Nothing is copied. The memory gets a new buffer when it grows, and that
empties every older view, so read `view` again after a call that allocates.

`dispose` lets go of the memory, and every later call is an error. The browser
takes the memory back when it next collects garbage. To use the same memory
again, for example at another size, export a function that calls
`memory/release`.

A module that runs out of memory or overflows its stack stops with a
`RuntimeError`.

The page needs `'wasm-unsafe-eval'` in the `script-src` of its content security
policy, if it has one. The server should send the file as `application/wasm`, or
the browser downloads all of it before it starts to compile. Browsers from
Chrome 112, Firefox 121 and Safari 18.2 on can run it. `load` fails in others,
so have something to fall back on.

## Types and tests

Vite doesn't check types. Declare the modules, and let TypeScript do it:

```sh
vite-plugin-cinch types src            # writes src/cinch-wasm.d.ts
vite-plugin-cinch types --check src    # fails if it's out of date
tsc --noEmit
```

TypeScript knows a module by its file name alone, so two can't share one.

`vite-plugin-cinch test FILE...` builds Cinch programs for this machine and runs
them, with the imports that a browser module has. A test can use the heap.

`pnpm test` here tests the plugin on projects that it makes in the system's
temporary folder.
