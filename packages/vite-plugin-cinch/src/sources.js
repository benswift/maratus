// Find the files of a Cinch program by following its imports.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { readModule } from "./source.js";

/** @import { Module, Place } from "./source.js" */

/**
 * @typedef {{ name: string, file: string, text: string, module: Module }} Source
 * @typedef {{ entry: Source, sources: Map<string, Source> }} Program All modules of the
 *   program by name, including the entry, but without those of the standard library.
 */

/** An error in a Cinch file. */
export class CinchError extends Error {
  /** @param {string} message @param {string} [file] @param {Place | null} [place] */
  constructor(message, file, place) {
    super(message);
    this.name = "CinchError";
    this.file = file;
    this.place = place ?? undefined;
  }
}

/** The Cinch modules that are included in this plugin. */
export const ownModules = fileURLToPath(new URL("../cinch", import.meta.url));

// The parts of the standard library that can only be used on a server.
const serverLibrary =
  /^(net|prim\/sys|effect\/(env|file|file-utils|find|fs|http|io|net|process|pty|resolv|rpc|signal|smtp|sql|syslog|tls|user|watch))(\/|$)/;

/**
 * Read a module and all modules that it imports, directly or indirectly.
 * @param {object} options
 * @param {string} options.file the path of the entry module
 * @param {string[]} options.folders the folders for imports, in addition to that of the module
 * @param {string} options.library the folder of the standard library
 * @param {boolean} options.browser whether the program is for a browser, so that a module for
 *   servers is an error
 * @returns {Program}
 */
export function readProgram({ file, folders, library, browser }) {
  const root = dirname(file);
  const places = [root, ...folders, ownModules];
  /** @type {Map<string, Source>} */
  const sources = new Map();
  /** @type {Map<string, Source>} the first module that imports each module */
  const importers = new Map();

  /** @param {Source} source */
  const chain = (source) => {
    const names = [source.name];
    for (let at = importers.get(source.name); at; at = importers.get(at.name))
      names.unshift(at.name);
    return names.join(" → ");
  };

  /** @param {string} name @param {string} path @returns {Source} */
  const add = (name, path) => {
    const text = readFileSync(path, "utf8");
    // Files are identified by their real paths in Vite, also those in a package that is linked in a
    // workspace.
    const source = { name, file: realpathSync(path), text, module: readModule(text) };
    sources.set(name, source);
    return source;
  };

  const entry = add(relative(root, file).replace(/\.cinch$/, ""), file);
  // Sources that are added to the map during this loop are also visited.
  for (const source of sources.values()) {
    if (browser && source.module.serverOnly) {
      const importer = importers.get(source.name);
      throw new CinchError(
        `\`${source.name}\` is only for servers, and this module is for a browser: ${chain(source)}.`,
        importer?.file ?? source.file,
        importer
          ? importer.module.imports.find(({ name }) => name === source.name)?.place
          : source.module.serverOnly,
      );
    }
    for (const { name, conditional, place } of source.module.imports) {
      if (sources.has(name)) continue;
      const path = places.map((folder) => join(folder, `${name}.cinch`)).find(existsSync);
      if (path) {
        importers.set(name, source);
        add(name, path);
      } else if (browser && !conditional && serverLibrary.test(name)) {
        throw new CinchError(
          `\`${name}\` is for files, sockets or processes, which aren't available in a browser: ${chain(source)} → ${name}.`,
          source.file,
          place,
        );
      } else if (!conditional && !existsSync(join(library, `${name}.cinch`))) {
        throw new CinchError(
          `There's no module \`${name}\` in any of these folders: ${[...places, library].join(", ")}.`,
          source.file,
          place,
        );
      }
    }
  }
  return { entry, sources };
}
