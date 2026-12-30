// Read the information for this plugin from the source of a Cinch module: the imports, the exports
// for JavaScript, and whether it's marked as only for servers. Everything else is checked by the
// compiler.

/**
 * @typedef {{ line: number, column: number }} Place
 * @typedef {{ name: string, conditional: boolean, place: Place }} Import
 * @typedef {{ name: string | null, type: string }} Parameter
 * @typedef {{ parameters: Parameter[], result: string }} Signature
 * @typedef {{ name: string, binding: string, signature: Signature, docs: string[], place: Place }} Export
 * @typedef {{ symbol: string, place: Place }} ForeignImport
 * @typedef {{
 *   imports: Import[],
 *   exports: Export[],
 *   foreignImports: ForeignImport[],
 *   aliases: Map<string, string>,
 *   serverOnly: Place | null,
 * }} Module
 */

/**
 * The text with every comment, string and character literal replaced by spaces, so that the rest
 * can be searched, and all positions remain the same.
 * @param {string} text
 */
export function withoutComments(text) {
  const blank = (/** @type {string} */ part) => part.replace(/[^\n]/g, " ");
  let out = "";
  let at = 0;
  while (at < text.length) {
    const start = at;
    if (text.startsWith("--", at)) {
      const end = text.indexOf("\n", at);
      at = end < 0 ? text.length : end;
      out += blank(text.slice(start, at));
    } else if (text.startsWith("{-", at)) {
      // Block comments can be nested.
      let depth = 0;
      do {
        if (text.startsWith("{-", at)) [depth, at] = [depth + 1, at + 2];
        else if (text.startsWith("-}", at)) [depth, at] = [depth - 1, at + 2];
        else at++;
      } while (depth > 0 && at < text.length);
      out += blank(text.slice(start, at));
    } else if (text[at] === '"') {
      at++;
      while (at < text.length && text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
      at = Math.min(at + 1, text.length);
      out += blank(text.slice(start, at));
    } else if (text[at] === "'" && !/[\w']/.test(text[at - 1] ?? "")) {
      // A character literal, such as '"'. After a letter, the quote is part of a name.
      const [character] = /^'(?:\\[^\n]{1,8}?|[^\\\n])'/.exec(text.slice(at, at + 12)) ?? ["'"];
      at += character.length;
      out += blank(character);
    } else out += text[at++];
  }
  return out;
}

/** @param {string} text @param {number} offset @returns {Place} */
function placeOf(text, offset) {
  const before = text.slice(0, offset);
  return { line: before.split("\n").length, column: offset - before.lastIndexOf("\n") };
}

/**
 * Split a type at its top-level arrows: `(a: I32) -> [IO] U32` has one parameter.
 * @param {string} type
 * @returns {Signature}
 */
export function readSignature(type) {
  /** @type {string[]} */
  const parts = [];
  let depth = 0;
  let part = "";
  for (let at = 0; at < type.length; at++) {
    if (depth === 0 && type.startsWith("->", at)) {
      parts.push(part);
      part = "";
      at++;
      continue;
    }
    if ("([{".includes(type[at])) depth++;
    if (")]}".includes(type[at])) depth--;
    part += type[at];
  }
  const tidy = (/** @type {string} */ text) => text.replace(/\s+/g, " ").trim();
  const parameters = parts.map(tidy).map((text) => {
    const named = /^\(\s*([\w'-]+)\s*:\s*(.+)\)$/.exec(text);
    return named ? { name: named[1], type: tidy(named[2]) } : { name: null, type: unwrap(text) };
  });
  // The effects before the result aren't relevant for JavaScript.
  return {
    parameters: parameters.filter(({ type }) => type !== "Unit"),
    result: unwrap(tidy(part.replace(/^\s*\[[^\]]*\]/, ""))),
  };
}

/** @param {string} type */
const unwrap = (type) => type.replace(/^\(\s*([\w/]+)\s*\)$/, "$1");

/**
 * @param {string} text
 * @returns {Module}
 */
export function readModule(text) {
  const code = withoutComments(text);

  // `import syntax web/html as html` is an import of `web/html`.
  const imports = [
    ...code.matchAll(
      /^([ \t]*)import[ \t]+(?:syntax[ \t]+(?!as\b))?([a-z_][\w'-]*(?:\/[a-z_][\w'-]*)*)/gm,
    ),
  ].map((found) => ({
    name: found[2],
    conditional: /#\[when\b[^\n]*\]\s*$/.test(code.slice(0, found.index)),
    place: placeOf(text, found.index + found[1].length),
  }));

  const aliases = new Map(
    [...code.matchAll(/^type[ \t]+([A-Z]\w*)[ \t]*=[ \t]*([\w/]+)[ \t]*$/gm)].map((found) => [
      found[1],
      found[2],
    ]),
  );

  // The name of a foreign function is a string, so it has to be read from the original text.
  const foreign = (/** @type {"import" | "export"} */ direction) =>
    [...code.matchAll(new RegExp(`^foreign[ \\t]+${direction}[ \\t]+\\w+`, "gm"))].map((found) => {
      const rest = found.index + found[0].length;
      const end = /\n(?=\S)/.exec(code.slice(rest));
      const stop = end ? rest + end.index : code.length;
      const symbol = /"([^"]*)"/.exec(text.slice(rest, stop));
      const [, binding = "", type = ""] =
        /([\w'-]+)\s*:\s*([^]*)/.exec(code.slice(rest, stop)) ?? [];
      return { symbol: symbol?.[1] ?? binding, binding, type, place: placeOf(text, found.index) };
    });

  const exports = foreign("export").map(({ symbol, binding, type, place }) => {
    const definition = readDefinition(text, code, binding);
    const signature = readSignature(type);
    // The names are optional in both places. Those in the export have precedence.
    const parameters = signature.parameters.map((parameter, i) => ({
      ...parameter,
      name: parameter.name ?? definition.signature.parameters[i]?.name ?? null,
    }));
    return {
      name: symbol,
      binding,
      signature: { ...signature, parameters },
      docs: definition.docs,
      place,
    };
  });

  const server = /^#!\[meta\([^\n)]*\bserver-only\b[^\n]*\]/m.exec(code);
  return {
    imports,
    exports,
    foreignImports: foreign("import").map(({ symbol, place }) => ({ symbol, place })),
    aliases,
    serverOnly: server && placeOf(text, server.index),
  };
}

/**
 * The signature of a function, and the comment above it.
 * @param {string} text @param {string} code @param {string} name
 * @returns {{ signature: Signature, docs: string[] }}
 */
function readDefinition(text, code, name) {
  const found = new RegExp(`^${name}[ \\t]*:(?!:)`, "m").exec(code);
  if (!found) return { signature: { parameters: [], result: "" }, docs: [] };
  const rest = found.index + found[0].length;
  const end = /\n(?=\S)/.exec(code.slice(rest));
  const above = text.slice(0, found.index).split("\n").slice(0, -1);
  while (/^#\[/.test(above.at(-1) ?? "")) above.pop();
  /** @type {string[]} */
  const comment = [];
  while (/^--/.test(above.at(-1) ?? "")) comment.unshift(/** @type {string} */ (above.pop()));
  const start = comment.findIndex((line) => /^-- \|/.test(line));
  return {
    signature: readSignature(code.slice(rest, end ? rest + end.index : undefined)),
    docs:
      start < 0
        ? []
        : comment.slice(start).map((line) => line.replace(/^--( \|)? ?/, "").trimEnd()),
  };
}

/**
 * The position of the definition of a function, for error messages.
 * @param {string} text @param {string} name
 * @returns {Place | null}
 */
export function findDefinition(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(`^(?:prim[ \\t]+)?(\\(?${escaped}\\)?)(?=[ \\t:=])`, "m").exec(
    withoutComments(text),
  );
  return found && placeOf(text, found.index + found[0].length - found[1].length);
}
