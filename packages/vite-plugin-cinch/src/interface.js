// The interface of a Cinch module in JavaScript: the types that are supported there, and their
// representation on both sides.

/** @import { Module, Place } from "./source.js" */

/**
 * @typedef {"none" | "u32" | "u64" | "void" | "f32-array"} Conversion The conversion of a
 *   result after the call. It's `none` if the number is already correct in JavaScript.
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

/** An error in a Cinch module, with its position. */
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

/** The names that are defined in every instance, in addition to the functions of the module. */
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
        // A type alias of `Handle` is declared as a separate type in TypeScript, so that a field
        // can't be passed where a font is required.
        handles.add(name);
        return { typescript: name, wasm: "i32", conversion: "u32" };
      }
      if (Object.hasOwn(types, last)) return types[last];
      const next = module.aliases.get(last);
      if (!next || seen.includes(next)) break;
      seen.push(next);
    }
    throw new SourceError(
      `The type \`${name}\` isn't supported in JavaScript. The supported types are ${supported}, and a \`type\` in this module that's an alias of one of them.`,
      place,
    );
  };

  /** @type {Set<string>} */
  const names = new Set();
  const functions = module.exports.map(({ name, signature, docs, place }) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
      throw new SourceError(`"${name}" isn't a valid name in JavaScript.`, place);
    }
    if (reserved.includes(name) || names.has(name)) {
      throw new SourceError(
        names.has(name)
          ? `There are two exports called "${name}".`
          : `\`${name}\` is already defined in every instance.`,
        place,
      );
    }
    names.add(name);
    const parameters = signature.parameters.map(({ name, type }, i) => {
      const resolved = resolve(type, place);
      if (resolved.conversion === "f32-array") {
        throw new SourceError(
          `\`${type}\` is only supported as a result. To pass numbers from JavaScript, write them to the view of an existing block, and pass the handle of this block.`,
          place,
        );
      }
      return { name: identifier(name, i), type: resolved };
    });
    return { name, docs, parameters, result: resolve(signature.result, place), place };
  });
  if (functions.length === 0) {
    throw new SourceError(
      'There are no exports for JavaScript in this module. Export a function with `foreign export ccall "name" name: …`.',
    );
  }
  return { handles: [...handles], functions };
}

/**
 * The name of a parameter in TypeScript: `glow-at` is converted to `glowAt`.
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
 * Compare the types in the source with those in the compiled module. A difference means that the
 * source wasn't parsed correctly by this plugin.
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
