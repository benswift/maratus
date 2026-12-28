// What JavaScript sees of a Cinch module: the types that can cross, and what each one is on
// both sides.

/** @import { Module, Place } from "./source.js" */

/**
 * @typedef {"none" | "u32" | "u64" | "void" | "f32-array"} Conversion What a result needs
 *   after the call. A number that JavaScript already reads correctly needs nothing.
 * @typedef {{ typescript: string, wasm: string | null, conversion: Conversion }} Type
 * @typedef {{
 *   name: string,
 *   docs: string[],
 *   parameters: { name: string, type: Type }[],
 *   result: Type,
 *   place: Place,
 * }} Call
 * @typedef {{ handles: string[], functions: Call[] }} Interface
 */

/** An error in a Cinch module, with the place that it's about. */
export class SourceError extends Error {
  /** @param {string} message @param {Place} [place] */
  constructor(message, place) {
    super(message);
    this.place = place;
  }
}

/** @type {Record<string, Type>} */
const types = {
  I32: { typescript: "number", wasm: "i32", conversion: "none" },
  U32: { typescript: "number", wasm: "i32", conversion: "u32" },
  I64: { typescript: "bigint", wasm: "i64", conversion: "none" },
  U64: { typescript: "bigint", wasm: "i64", conversion: "u64" },
  F32: { typescript: "number", wasm: "f32", conversion: "none" },
  F64: { typescript: "number", wasm: "f64", conversion: "none" },
  Unit: { typescript: "void", wasm: null, conversion: "void" },
  // From `browser/memory`
  F32Array: { typescript: "Numbers", wasm: "i64", conversion: "f32-array" },
};
const supported = "I32, U32, I64, U64, F32, F64, Unit, F32Array and Handle";

/** The names that an instance has besides the module's functions. */
const reserved = ["dispose"];

/**
 * @param {Module} module
 * @returns {Interface}
 */
export function describe(module) {
  /** @type {Set<string>} */
  const handles = new Set();

  /** @param {string} name @param {Place} place @returns {Type} */
  const resolve = (name, place) => {
    const seen = [name];
    for (;;) {
      const last = /** @type {string} */ (seen.at(-1));
      if (last === "Handle") {
        // A name for a handle is a type of its own in TypeScript, so that a field can't be
        // passed where a font belongs.
        handles.add(name);
        return { typescript: name, wasm: "i32", conversion: "u32" };
      }
      if (Object.hasOwn(types, last)) return types[last];
      const next = module.aliases.get(last);
      if (!next || seen.includes(next)) break;
      seen.push(next);
    }
    throw new SourceError(
      `\`${name}\` can't cross between Cinch and JavaScript. These can: ${supported}, and a \`type\` in this module that's another name for one of them.`,
      place,
    );
  };

  /** @type {Set<string>} */
  const names = new Set();
  const functions = module.exports.map(({ name, signature, docs, place }) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
      throw new SourceError(`"${name}" isn't a name in JavaScript.`, place);
    }
    if (reserved.includes(name) || names.has(name)) {
      throw new SourceError(
        names.has(name)
          ? `There are two exports called "${name}".`
          : `Every instance has a \`${name}\` already.`,
        place,
      );
    }
    names.add(name);
    const parameters = signature.parameters.map(({ name, type }, i) => {
      const resolved = resolve(type, place);
      if (resolved.conversion === "f32-array") {
        throw new SourceError(
          `\`${type}\` can only be a result. JavaScript writes to the numbers that it gets, and passes the handle that they belong to.`,
          place,
        );
      }
      return { name: identifier(name, i), type: resolved };
    });
    return { name, docs, parameters, result: resolve(signature.result, place), place };
  });
  if (functions.length === 0) {
    throw new SourceError(
      'Nothing here is for JavaScript. Export a function with `foreign export ccall "name" name: …`.',
    );
  }
  return { handles: [...handles], functions };
}

/**
 * A parameter's name in TypeScript: `glow-at` becomes `glowAt`.
 * @param {string | null} name @param {number} index
 */
function identifier(name, index) {
  const words = (name ?? "").split(/[-']/).filter(Boolean);
  const joined = words
    .map((word, i) => (i ? word[0].toUpperCase() + word.slice(1) : word))
    .join("");
  if (!joined) return `argument${index + 1}`;
  return keywords.has(joined) ? `${joined}_` : joined;
}

const keywords = new Set(
  "break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await arguments eval".split(
    " ",
  ),
);

/**
 * Compares what the text says with what the compiler made. They only differ if this plugin
 * read the module wrongly.
 * @param {Interface} described
 * @param {Map<string, import("./wasm.js").FunctionType>} compiled
 */
export function checkTypes({ functions }, compiled) {
  for (const { name, parameters, result, place } of functions) {
    const expected = signature(
      parameters.map(({ type }) => type.wasm),
      [result.wasm],
    );
    const found = compiled.get(name);
    const actual = found ? signature(found.parameters, found.results) : "missing";
    if (actual !== expected) {
      throw new SourceError(
        `"${name}" should be ${expected} in WebAssembly, and it's ${actual}.`,
        place,
      );
    }
  }
}

/** @param {(string | null)[]} parameters @param {(string | null)[]} results */
const signature = (parameters, results) =>
  `(${parameters.join(", ")}) -> (${results.filter(Boolean).join(", ")})`;
