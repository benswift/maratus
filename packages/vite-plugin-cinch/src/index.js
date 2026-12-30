// A Vite plugin for Cinch in the browser: `import { load } from "./radiance.cinch?wasm"`.

import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { compile, findTools } from "./compiler.js";
import { glue } from "./glue.js";
import { checkTypes, describe, SourceError } from "./interface.js";
import { CinchError, readProgram } from "./sources.js";
import { readBinary } from "./wasm.js";

/** @typedef {import("vite").Plugin} Plugin */

const query = ".cinch?wasm";
const runtime = fileURLToPath(new URL("./runtime.js", import.meta.url));

/**
 * @param {object} [options]
 * @param {string[]} [options.folders] the folders for imports, in addition to the folder of the
 *   module. They're relative to the root of the Vite project.
 * @returns {Plugin}
 */
export default function cinch({ folders = [] } = {}) {
  let root = process.cwd();
  let cache = "";
  /** @type {import("vite").Logger | undefined} */
  let logger;
  /** @type {ReturnType<typeof findTools> | undefined} */
  let tools;
  /** @type {Map<string, Promise<unknown>>} the latest compilation of each module */
  const running = new Map();

  /** @param {string} file */
  function read(file) {
    tools ??= findTools();
    return readProgram({
      file,
      folders: folders.map((folder) => resolve(root, folder)),
      library: tools.library,
      browser: true,
    });
  }

  /** @param {string} file @param {ReturnType<typeof readProgram>} program */
  async function build(file, program) {
    const described = describe(program.entry.module);
    const result = await compile({
      program,
      exports: described.functions.map(({ name }) => name),
      tools: tools ?? findTools(),
      cache,
    });
    checkTypes(described, readBinary(result.bytes).exports);
    if (result.milliseconds !== null) {
      const size = (result.bytes.length / 1000).toFixed(1);
      logger?.info(
        `${relative(root, file)}: ${size} kB in ${(result.milliseconds / 1000).toFixed(1)} s`,
      );
    }
    return { described, ...result };
  }

  return {
    name: "cinch",
    enforce: "pre",

    configResolved(config) {
      root = config.root;
      cache = join(config.cacheDir, "cinch");
      logger = config.logger;
    },

    async resolveId(source, importer) {
      if (!source.endsWith(query)) return;
      const found = await this.resolve(source.slice(0, -"?wasm".length), importer, {
        skipSelf: true,
      });
      return found && `${found.id}?wasm`;
    },

    async load(id) {
      if (!id.endsWith(query)) return;
      const file = id.slice(0, -"?wasm".length);
      try {
        const program = read(file);
        // The module is compiled again after a change in any of these files.
        for (const { file } of program.sources.values()) this.addWatchFile(file);
        // A second request for the same module waits for the first one, and uses its result.
        const result = (running.get(file) ?? Promise.resolve()).then(
          () => build(file, program),
          () => build(file, program),
        );
        running.set(file, result);
        const { described, file: binary, bytes } = await result;
        const browser = this.environment?.config.consumer !== "server";
        return {
          code: glue({
            file: basename(file),
            interface: described,
            runtime,
            binary: browser ? { url: binary } : { bytes },
          }),
          map: null,
          moduleType: "js",
        };
      } catch (error) {
        return this.error(report(error, file, root));
      }
    },
  };
}

/**
 * An error with its position, so that the lines around it are displayed by Vite.
 * @param {unknown} error @param {string} entry @param {string} root
 */
function report(error, entry, root) {
  if (!(error instanceof CinchError || error instanceof SourceError)) throw error;
  const file = error instanceof CinchError ? error.file : entry;
  if (!file) return { message: error.message };
  const { place } = error;
  const where = relative(root, file);
  return {
    message: `${where}${place ? `:${place.line}:${place.column}` : ""}: ${error.message}`,
    id: file,
    loc: place && { file, line: place.line, column: place.column - 1 },
  };
}
