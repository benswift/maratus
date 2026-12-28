// Finds which functions of a module need something that a browser doesn't have, from the
// module's LLVM IR.

/**
 * @typedef {{ name: string, needs: string[], path: string[] }} Culprit `path` leads from the
 *   function to the export that needs it
 */

const symbol = /@("(?:[^"\\]|\\.)*"|[\w.$-]+)/g;
const plain = (/** @type {string} */ name) => name.replace(/^"|"$/g, "");

/**
 * @param {string} ir
 * @param {string[]} exports
 * @param {Set<string>} missing the symbols that nothing defines
 * @returns {Culprit[]}
 */
export function findCulprits(ir, exports, missing) {
  /** @type {Map<string, Set<string>>} */
  const uses = new Map();
  /** @type {Set<string> | null} */
  let current = null;
  for (const line of ir.split("\n")) {
    if (line.startsWith("define ")) {
      const [name] = line.match(symbol) ?? [];
      current = new Set();
      if (name) uses.set(plain(name.slice(1)), current);
    } else if (line === "}") current = null;
    else if (current) for (const [, name] of line.matchAll(symbol)) current.add(plain(name));
  }

  /** @type {Map<string, string | null>} each function that's reached, and from where */
  const reached = new Map(exports.map((name) => [name, null]));
  /** @type {Culprit[]} */
  const culprits = [];
  for (const name of reached.keys()) {
    const needs = [];
    for (const used of uses.get(name) ?? []) {
      if (missing.has(used)) needs.push(used);
      else if (uses.has(used) && !reached.has(used)) reached.set(used, name);
    }
    if (needs.length) {
      const path = [];
      for (let at = reached.get(name); at; at = reached.get(at)) path.push(at);
      culprits.push({ name, needs, path });
    }
  }
  return culprits;
}

/**
 * The module and the function that a symbol comes from. The compiler adds endings to the
 * copies and the lambdas that it makes: `radiance/field.cone.lam0.app` is part of `cone`.
 * @param {string} symbol
 */
export function sourceOf(symbol) {
  const found = /^([a-z_][\w'/-]*)\.([^.$]+)/.exec(symbol);
  return found && { module: found[1], name: found[2] };
}
