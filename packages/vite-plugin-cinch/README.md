# vite-plugin-cinch

A Vite plugin that compiles Cinch modules to WebAssembly, with types for
TypeScript.

```ts
import { load } from "./radiance.cinch?wasm";

const { instantiate } = await load();
const radiance = instantiate();
const field = radiance.create(64, 36, 1);
```

The environment variable `CINCH_HOME` has to contain the path of a Cinch
checkout with a built compiler. The plugin also needs Clang and `wasm-ld` from
LLVM 21 or newer. It looks for them beside `CINCH_HOME` and on the `PATH`,
unless `CINCH_CLANG` and `CINCH_WASM_LD` contain their paths. On macOS, install
them with `brew install llvm lld`, because Apple's Clang doesn't support
WebAssembly.

```js
// vite.config.mjs
import cinch from "vite-plugin-cinch";

export default { plugins: [cinch({ folders: ["shared"] })] };
```

A module can import other modules from its own folder, from `folders`, from this
plugin's `cinch/`, and from the compiler's library. A change to any of them
compiles the module again. A production build contains the module as an asset
with a content hash in its name.

## Writing a module

`foreign export` exports a function to JavaScript, under the name in quotes:

```cinch
-- | How bright a pixel is at `x`.
brightness: (field: Field) -> (x: I32) -> [IO] F32

foreign export ccall "brightness" brightness: Field -> I32 -> [IO] F32
```

Arguments and results can have these types:

| Cinch | JavaScript |
| --- | --- |
| `I32`, `U32`, `F32`, `F64` | a `number` |
| `I64`, `U64` | a `bigint` |
| `Unit` | no value |
| `Handle` from `browser/memory` | a block of the module's memory, which JavaScript keeps and passes back |
| `F32Array` from `browser/memory` | numbers that JavaScript can read and write in the module's memory |

A type alias for a handle, such as `type Field = Handle`, becomes a distinct
type in TypeScript.

Cinch's runtime doesn't compile to WebAssembly, and would reserve 256 MB of
memory. A browser module therefore can't use the heap. The plugin checks the
compiled binary for this, and its error names the function.

- numbers, records with `#[repr(value)]` and constructors without fields don't
  use the heap
- lambdas, tuples, lists, strings and other records do. So does a function that
  has effects and no parameter, which can take a `Unit` instead
- data that has to last from one call to the next goes into blocks from
  `browser/memory`, which keep their address until `release` frees all of them
- `browser/lanes` has SIMD operations on four numbers at a time

Some functions of the library need the heap too, such as `log-f64` and
`pow-f64`. The error then contains the line that calls them.

A browser module can't call JavaScript or C. It also can't import a module that
starts with `#![meta(server-only)]`, or the library's modules for files, sockets
and processes. The error contains the chain of imports.

## Using a module

`load` fetches and compiles the module once per page. Each call of `instantiate`
creates an instance with its own memory.

An `F32Array` is an object with a `view`, a `Float32Array` on the module's
memory. Nothing is copied. When the memory grows, the browser replaces its
buffer and every older view becomes empty, so read `view` again after a call
that allocates memory.

`dispose` releases the memory of an instance, which the browser frees at a later
garbage collection. Any call after that throws an error. To reuse the memory,
for example at another size, export a function that calls `memory/release`.

A module that runs out of memory or overflows its stack throws a `RuntimeError`.

If the page has a content security policy, its `script-src` needs
`'wasm-unsafe-eval'`. Serve the file as `application/wasm`, so that the browser
can compile it during the download. The modules run in Chrome from version 112,
Firefox from 121 and Safari from 18.2. In other browsers `load` fails, so
provide a fallback.

## Types and tests

Vite doesn't check types. Generate the declarations of the modules, and check
them with TypeScript:

```sh
vite-plugin-cinch types src            # writes src/cinch-wasm.d.ts
vite-plugin-cinch types --check src    # fails if it's out of date
tsc --noEmit
```

TypeScript identifies a module by its file name alone, so two modules can't have
the same name.

`vite-plugin-cinch test FILE...` compiles Cinch programs for the current machine
and runs them, with the same imports as browser modules. Tests can use the heap.

`pnpm test` in this folder tests the plugin on projects that it creates in the
system's temporary folder.
