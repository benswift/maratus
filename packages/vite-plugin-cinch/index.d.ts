import type { Plugin } from "vite";

export interface Options {
  /**
   * The folders for imports, in addition to the folder of the module. They're relative to the root
   * of the Vite project.
   */
  folders?: string[];
}

/** Compile `import { load } from "./module.cinch?wasm"` to WebAssembly. */
export default function cinch(options?: Options): Plugin;
