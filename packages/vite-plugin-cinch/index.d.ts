import type { Plugin } from "vite";

export interface Options {
  /** Where a module's imports can be, besides its own folder. They're relative to Vite's root. */
  folders?: string[];
}

/** Compiles `import { load } from "./module.cinch?wasm"` to WebAssembly. */
export default function cinch(options?: Options): Plugin;
