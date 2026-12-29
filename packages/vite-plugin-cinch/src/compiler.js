// Compiles a Cinch module to WebAssembly.
//
// `cinch build` can't do it, because Cinch's runtime doesn't compile for wasm32, and it would
// reserve 256 MB if it did. So the compiler writes LLVM IR, Clang and LLD make the binary, and
// a module that needs the runtime is an error that says which function needs it.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, join, relative } from "node:path";
import { promisify } from "node:util";

import { findCulprits, sourceOf } from "./blame.js";
import { findDefinition } from "./source.js";
import { CinchError } from "./sources.js";
import { readBinary } from "./wasm.js";

/** @import { Program, Source } from "./sources.js" */

/**
 * @typedef {{ cinch: string, clang: string, linker: string, library: string }} Tools
 */

const run = promisify(execFile);
const target = "wasm32-unknown-unknown";

// Everything here is in Safari 18.2, Firefox 121 and Chrome 112 or newer. The compiler makes
// tail calls, which are the newest of these.
const clangFlags = [
  `--target=${target}`,
  "-O2",
  "-msimd128",
  "-mbulk-memory",
  "-Wno-override-module",
];
// Without specialisation, the solver in this repository is 17 kB instead of 37, and as fast.
const cinchFlags = ["emit-ir", "--no-specialise-arguments", "--target", target];
const linkerFlags = [
  "--no-entry",
  "--gc-sections",
  "--strip-all",
  "--allow-undefined",
  // A stack that overflows stops the module there, because it runs into address 0.
  "--stack-first",
  "-z",
  "stack-size=65536",
];

/**
 * Finds the compiler, Clang and LLD. `CINCH_HOME` is the compiler's checkout.
 * @param {NodeJS.ProcessEnv} env
 * @returns {Tools}
 */
export function findTools(env = process.env) {
  const home = env.CINCH_HOME;
  if (!home) {
    throw new CinchError("CINCH_HOME isn't set. It's the folder of the Cinch compiler's checkout.");
  }
  const cinch = join(home, "seed/target/release/cinch");
  if (!existsSync(cinch)) {
    throw new CinchError(`There's no compiler at ${cinch}. CINCH_HOME is ${home}.`);
  }
  const onPath = (/** @type {string} */ name) =>
    (env.PATH ?? "")
      .split(delimiter)
      .map((folder) => join(folder, name))
      .find(existsSync);
  const beside = join(home, "../llvm/bin");
  // Apple's Clang can't make WebAssembly, and Homebrew's isn't on the PATH.
  const homebrew = "/opt/homebrew/opt/llvm/bin/clang";
  const clang = [env.CINCH_CLANG, join(beside, "clang"), homebrew, onPath("clang")].find(
    (path) => path && existsSync(path),
  );
  if (!clang) {
    throw new CinchError(
      "There's no Clang on the PATH or beside CINCH_HOME. CINCH_CLANG can say where it is.",
    );
  }
  const linker = [
    env.CINCH_WASM_LD,
    join(dirname(clang), "wasm-ld"),
    join(beside, "wasm-ld"),
    onPath("wasm-ld"),
  ].find((path) => path && existsSync(path));
  if (!linker) {
    throw new CinchError(
      "There's no wasm-ld on the PATH or beside Clang. It's part of LLD, and CINCH_WASM_LD can say where it is.",
    );
  }
  return { cinch, clang, linker, library: join(home, "packages/stdlib") };
}

/**
 * Puts links to a program's modules in one folder, because the compiler looks for imports
 * beside the program, and writes its own files there.
 * @param {Program} program @param {string} folder
 */
export async function stage({ sources }, folder) {
  await rm(folder, { recursive: true, force: true });
  for (const { name, file } of sources.values()) {
    const link = join(folder, `${name}.cinch`);
    await mkdir(dirname(link), { recursive: true });
    await symlink(file, link);
  }
}

/**
 * Compiles a program for a browser, or finds the result of the last time.
 * @param {object} options
 * @param {Program} options.program
 * @param {string[]} options.exports the functions for JavaScript
 * @param {Tools} options.tools
 * @param {string} options.cache a folder that this can fill
 * @returns {Promise<{ file: string, bytes: Uint8Array<ArrayBuffer>, milliseconds: number | null }>}
 *   `milliseconds` is null if nothing had changed
 */
export async function compile({ program, exports, tools, cache }) {
  const { entry, sources } = program;
  const name = basename(entry.name);
  // Vite names the asset after the file, so the key is the folder's name.
  const file = join(cache, await keyOf(program, exports, tools), `${name}.wasm`);
  if (existsSync(file)) return { file, bytes: await read(file), milliseconds: null };

  const started = performance.now();
  // One folder for each module, so that the compiler finds its own cache there.
  const place = createHash("sha256").update(entry.file).digest("hex").slice(0, 8);
  const folder = join(cache, `${name}-${place}`);
  const staged = join(folder, "modules");
  await stage(program, staged);
  const ir = join(folder, "module.ll");
  await runCinch(tools.cinch, [...cinchFlags, `${entry.name}.cinch`, "-o", ir], staged, sources);
  // Every module starts by turning on the part of the runtime that frees memory. Here it has
  // nothing to do.
  const text = (await readFile(ir, "utf8")).replace(
    /^declare void @cinch_reclaim_enable\(\).*$/m,
    "define void @cinch_reclaim_enable() { ret void }",
  );
  await writeFile(ir, text);

  const object = join(folder, "module.o");
  const linked = join(folder, "module.wasm");
  await run(tools.clang, [...clangFlags, "-c", ir, "-o", object]);
  await run(tools.linker, [
    ...linkerFlags,
    ...["__wasm_call_ctors", ...exports].map((name) => `--export=${name}`),
    object,
    "-o",
    linked,
  ]);
  const bytes = await read(linked);
  const { imports } = readBinary(bytes);
  if (imports.length) throw await explain({ imports, ir, exports, program, tools });
  await mkdir(dirname(file), { recursive: true });
  await rename(linked, file);
  return { file, bytes, milliseconds: performance.now() - started };
}

const read = async (/** @type {string} */ file) => new Uint8Array(await readFile(file));

/** @param {Program} program @param {string[]} exports @param {Tools} tools */
async function keyOf({ sources }, exports, tools) {
  const hash = createHash("sha256");
  const add = (/** @type {string} */ text) => hash.update(`${text.length}:${text}`);
  for (const flag of [...cinchFlags, ...clangFlags, ...linkerFlags, ...exports]) add(flag);
  for (const tool of [tools.cinch, tools.clang, tools.linker]) {
    const { size, mtimeMs } = await stat(tool);
    add(`${tool} ${size} ${mtimeMs}`);
  }
  for (const { name, text } of [...sources.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    add(name);
    add(text);
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * Runs the compiler on a staged program, and turns its message into one about the real file.
 * @param {string} cinch @param {string[]} args @param {string} staged
 * @param {Map<string, Source>} sources
 */
export async function runCinch(cinch, args, staged, sources) {
  try {
    await run(cinch, args, { cwd: staged, maxBuffer: 2 ** 26 });
  } catch (failure) {
    const { stderr, message } = /** @type {Error & { stderr?: string }} */ (failure);
    throw readMessage(stderr?.trim() || message, sources);
  }
}

/**
 * The compiler writes `cinch: a/b.cinch: 3:7: message` or `cinch: 3:7: message (in a/b.cinch)`.
 * @param {string} output @param {Map<string, Source>} sources
 */
export function readMessage(output, sources) {
  const found =
    /^cinch: (?:([\w./'-]+\.cinch): )?(\d+):(\d+): ([^]*?)(?: \(in ([\w./'-]+\.cinch)\))?$/.exec(
      output,
    );
  const [entry] = sources.values();
  const file = found && (found[1] ?? found[5]);
  const source = file ? sources.get(file.replace(/\.cinch$/, "")) : found && entry;
  if (!found || !source)
    return hidden(output, sources) ?? new CinchError(output.replace(/^cinch: /, ""));
  return new CinchError(found[4], source.file, {
    line: Number(found[2]),
    column: Number(found[3]),
  });
}

/**
 * A file called `data.cinch` hides the library's folder `data` from the program that it's in,
 * and the compiler only says that it can't find what's in that folder.
 * @param {string} output @param {Map<string, Source>} sources
 */
function hidden(output, sources) {
  const [, module, folder, by] =
    /module (([\w-]+)\/\S+) is imported by (\S+), but/.exec(output) ?? [];
  const importer = sources.get(by);
  if (!importer || !sources.has(folder)) return null;
  return new CinchError(
    `There's no \`${module}\`, because \`${folder}.cinch\` hides the library's folder \`${folder}\`. Give that file another name.`,
    importer.file,
    importer.module.imports.find(({ name }) => name === module)?.place,
  );
}

/**
 * Says which functions need something that a browser doesn't have, and where they are.
 * @param {object} options
 * @param {string[]} options.imports
 * @param {string} options.ir
 * @param {string[]} options.exports
 * @param {Program} options.program
 * @param {Tools} options.tools
 */
async function explain({ imports, ir, exports, program, tools }) {
  const { entry, sources } = program;
  const foreign = [...sources.values()].flatMap(({ file, module }) =>
    module.foreignImports
      .filter(({ symbol }) => imports.includes(symbol))
      .map((found) => ({ ...found, file })),
  )[0];
  if (foreign) {
    return new CinchError(
      `\`${foreign.symbol}\` is a C function, and a browser module can only have Cinch in it. JavaScript can call Cinch, and Cinch can't call JavaScript.`,
      foreign.file,
      foreign.place,
    );
  }

  // The optimiser removes much of what a function seems to need, so ask after it has run.
  const optimised = `${ir.replace(/\.ll$/, "")}.optimised.ll`;
  await run(tools.clang, [...clangFlags, "-S", "-emit-llvm", ir, "-o", optimised]);
  const culprits = findCulprits(await readFile(optimised, "utf8"), exports, new Set(imports));

  const own = (/** @type {string} */ symbol) => {
    const found = sourceOf(symbol);
    const source =
      found && (sources.get(found.module) ?? (found.module === "main" ? entry : undefined));
    return source && { source, name: found.name };
  };
  /** @type {Map<string, { source: Source, name: string, through: string | null, needs: string[] }>} */
  const blamed = new Map();
  for (const { name, needs, path } of culprits) {
    // For a function in the library, the one to change is the caller.
    const steps = [name, ...path];
    const at = steps.findIndex(own);
    const caller = own(steps[at] ?? "");
    if (!caller) continue;
    const library = at > 0 ? sourceOf(steps[at - 1]) : null;
    const key = `${caller.source.name}.${caller.name}`;
    if (!blamed.has(key)) {
      blamed.set(key, {
        ...caller,
        through: library && `\`${library.name}\` from \`${library.module}\``,
        needs,
      });
    }
  }
  const lines = [...blamed.values()].slice(0, 6).map(({ source, name, through, needs }) => {
    const place = findDefinition(source.text, name);
    const where = `${relative(dirname(entry.file), source.file)}${place ? `:${place.line}` : ""}`;
    const what = needs.some((symbol) => /^cinch_(alloc|free|drop)/.test(symbol))
      ? "the heap"
      : needs
          .map((symbol) => (symbol === "cinch_panic" ? "to stop with a panic" : `\`${symbol}\``))
          .join(", ");
    return `  ${where}: \`${name}\` needs ${what}${through ? `, through ${through}` : ""}`;
  });
  const [first] = blamed.values();
  return new CinchError(
    [
      "A browser module can't use Cinch's runtime, which has the heap, because it doesn't compile for WebAssembly and would reserve 256 MB.",
      ...(lines.length ? lines : [`  Something needs ${imports.join(", ")}.`]),
      "Lambdas, tuples, lists, strings, records without `#[repr(value)]`, and functions with effects and no parameter are all on the heap. `browser/memory` has blocks of numbers that aren't.",
    ].join("\n"),
    first?.source.file ?? entry.file,
    first && findDefinition(first.source.text, first.name),
  );
}
