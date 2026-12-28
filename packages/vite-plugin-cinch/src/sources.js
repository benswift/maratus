// Finds the files that make up a Cinch program, by following its imports.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { readModule } from "./source.js";

/** @import { Module, Place } from "./source.js" */

/**
 * @typedef {{ name: string, file: string, text: string, module: Module }} Source
 * @typedef {{ entry: Source, sources: Map<string, Source> }} Program Every module of the
 *   program that isn't the compiler's, by its name. The entry is one of them.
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

/** The Cinch modules that come with this plugin. */
export const ownModules = fileURLToPath(new URL("../cinch", import.meta.url));

// Parts of the compiler's library that only do something on a server.
const serverLibrary =
  /^(net|prim\/sys|effect\/(env|file|file-utils|find|fs|http|io|net|process|pty|resolv|rpc|signal|smtp|sql|syslog|tls|user|watch))(\/|$)/;

/**
 * Reads a module and everything that it imports.
 * @param {object} options
 * @param {string} options.file the module to start from
 * @param {string[]} options.folders where imports are, after the module's own folder
 * @param {string} options.library the folder of the compiler's library
 * @param {boolean} options.browser whether the program is for a browser, so that a module
 *   for servers is an error
 * @returns {Program}
 */
export function readProgram({ file, folders, library, browser }) {
  const root = dirname(file);
  const places = [root, ...folders, ownModules];
  /** @type {Map<string, Source>} */
  const sources = new Map();
  /** @type {Map<string, Source>} who imported a module first */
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
    // Vite knows files by their real paths, also those in a package that a workspace links.
    const source = { name, file: realpathSync(path), text, module: readModule(text) };
    sources.set(name, source);
    return source;
  };

  const entry = add(relative(root, file).replace(/\.cinch$/, ""), file);
  // A map visits what's added to it on the way.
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
          `\`${name}\` works with files, sockets or processes, which a browser module doesn't have: ${chain(source)} → ${name}.`,
          source.file,
          place,
        );
      } else if (!conditional && !existsSync(join(library, `${name}.cinch`))) {
        throw new CinchError(
          `There's no module \`${name}\`. I looked in ${[...places, library].join(", ")}.`,
          source.file,
          place,
        );
      }
    }
  }
  return { entry, sources };
}
