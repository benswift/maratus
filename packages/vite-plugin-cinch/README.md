# vite-plugin-cinch

A Vite plugin for compiling Cinch modules to WebAssembly, with types for
TypeScript.

```ts
import { load } from "./radiance.cinch?wasm";

const { instantiate } = await load();
const radiance = instantiate();
const field = radiance.create(64, 36, 1);
```

Set the environment variable `CINCH_HOME` to the path of a Cinch checkout with a
built compiler. Clang and `wasm-ld` from LLVM 21 or newer are also required,
either beside `CINCH_HOME` or on the `PATH`. If they're somewhere else, set
`CINCH_CLANG` and `CINCH_WASM_LD` to their paths. On macOS, install them with
`brew install llvm lld`, because there is no support for WebAssembly in Apple's
Clang.

```js
// vite.config.mjs
import cinch from "vite-plugin-cinch";

export default { plugins: [cinch({ folders: ["shared"] })] };
```

Modules can be imported from the folder of the module itself, from `folders`,
from `cinch/` in this plugin, and from the library of the compiler. After a
change to any of them, the module is compiled again. In a production build, it's
an asset with a content hash in the name.

## Writing a module

Use `foreign export` to export a function to JavaScript, under the name in
quotes:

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
| `Handle` from `browser/memory` | a reference to a block in the memory of the module, for use as an argument in later calls |
| `F32Array` from `browser/memory` | numbers in the memory of the module, which can be read and changed in JavaScript |

A type alias for a handle, such as `type Field = Handle`, is a distinct type in
TypeScript.

There is no heap in a browser module, because the runtime of Cinch can't be
compiled to WebAssembly, and would reserve 256 MB of memory. The compiled binary
is checked for heap allocations, and the error message contains the name of the
function.

- numbers, records with `#[repr(value)]` and constructors without fields aren't
  allocated on the heap
- lambdas, tuples, lists, strings and other records are. So is a function with
  effects and without a parameter, so add a parameter of the type `Unit`
- store data that has to last from one call to the next in blocks from
  `browser/memory`. Their addresses stay the same until you free all of them
  with `release`
- `browser/lanes` contains SIMD operations on four numbers at a time

Some functions of the library, such as `log-f64` and `pow-f64`, also allocate
memory on the heap. The error message then contains the line with the call.

A browser module can't contain calls to JavaScript or C, or imports of a module
that starts with `#![meta(server-only)]`, or of the library modules for files,
sockets and processes. The error message contains the chain of imports.

## Using a module

The module is fetched and compiled once per page, in the first call of `load`.
Each call of `instantiate` returns a new instance with separate memory.

An `F32Array` is an object with a `view`, a `Float32Array` on the memory of the
module. Nothing is copied. When the memory grows, its buffer is replaced and
every older view becomes empty, so read `view` again after a call that allocates
memory.

Call `dispose` to release the memory of an instance, which is then freed at a
later garbage collection. Any call after that throws an error. To reuse the
memory, for example at another size, export a function that calls
`memory/release`.

If a module runs out of memory or its stack overflows, the call throws a
`RuntimeError`.

If there is a content security policy for the page, `'wasm-unsafe-eval'` is
required in `script-src`. Serve the file as `application/wasm`, so that it can
be compiled during the download. The minimum versions are Chrome 112, Firefox
121 and Safari 18.2. In other browsers `load` fails, so provide a fallback.

## Types and tests

Types aren't checked by Vite. Generate the declarations of the modules, and
check them with TypeScript:

```sh
vite-plugin-cinch types src            # write src/cinch-wasm.d.ts
vite-plugin-cinch types --check src    # fail if it's out of date
tsc --noEmit
```

In TypeScript, a module is identified by the file name alone, so two modules
can't have the same name.

With `vite-plugin-cinch test FILE...`, Cinch programs are compiled for the
current machine and run, with the same imports as in browser modules. The heap
is available in tests.

Run `pnpm test` in this folder to test the plugin itself. The projects for these
tests are created in the temporary folder of the system.
