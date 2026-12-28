// Runs in the browser. It loads a Cinch module, and gives JavaScript instances of it.

/**
 * @typedef {import("./interface.js").Conversion} Conversion
 * @typedef {() => Promise<Response> | Uint8Array<ArrayBuffer>} Source
 */

/**
 * @param {string} file for messages
 * @param {Source} source
 * @param {Record<string, Conversion>} functions what each function's result needs
 */
export function loader(file, source, functions) {
  /** @type {Promise<{ instantiate: () => object }> | undefined} */
  let loaded;
  return () => {
    loaded ??= compile(source).then((module) => ({
      instantiate: () => instantiate(file, module, functions),
    }));
    // A failure isn't kept, so that a later call can try again.
    loaded.catch(() => (loaded = undefined));
    return loaded;
  };
}

/** @param {Source} source */
async function compile(source) {
  const found = await source();
  if (found instanceof Uint8Array) return WebAssembly.compile(found);
  if (!found.ok) throw new Error(`${found.url}: ${found.status} ${found.statusText}`);
  // A browser only compiles while it downloads if the server gives the right type.
  return found.headers.get("Content-Type")?.startsWith("application/wasm")
    ? WebAssembly.compileStreaming(found)
    : WebAssembly.compile(await found.arrayBuffer());
}

/**
 * @param {string} file
 * @param {WebAssembly.Module} module
 * @param {Record<string, Conversion>} functions
 */
function instantiate(file, module, functions) {
  /** @type {any} */
  let exports = new WebAssembly.Instance(module).exports;
  exports.__wasm_call_ctors?.();

  const live = () => {
    if (!exports) throw new Error(`This instance of ${file} was disposed.`);
    return exports;
  };

  // The memory's buffer is a new one after it grows, and views of the old one are empty.
  const numbers = (/** @type {bigint} */ packed) => {
    const start = Number(BigInt.asUintN(32, packed >> 32n));
    const length = Number(BigInt.asUintN(32, packed));
    let view = new Float32Array(live().memory.buffer, start, length);
    return {
      get view() {
        const { buffer } = live().memory;
        if (view.buffer !== buffer) view = new Float32Array(buffer, start, length);
        return view;
      },
    };
  };

  const wrap = (/** @type {Function} */ call, /** @type {Conversion} */ conversion) => {
    if (conversion === "u32") return (/** @type {any[]} */ ...given) => call(...given) >>> 0;
    if (conversion === "u64") {
      return (/** @type {any[]} */ ...given) => BigInt.asUintN(64, call(...given));
    }
    if (conversion === "f32-array")
      return (/** @type {any[]} */ ...given) => numbers(call(...given));
    return call;
  };

  // The browser takes the memory back once nothing refers to the instance, so disposal has to
  // replace the functions too. A page can keep the object itself.
  /** @type {Record<string, Function>} */
  const instance = {
    dispose() {
      exports = undefined;
      for (const name of Object.keys(functions)) instance[name] = live;
    },
  };
  for (const [name, conversion] of Object.entries(functions)) {
    instance[name] = wrap(exports[name], conversion);
  }
  return instance;
}
