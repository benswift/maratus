// TypeScript's declarations for the Cinch modules of a project. TypeScript matches an import
// by the end of its path, so each module is declared under its file name.

/** @import { Interface } from "./interface.js" */

const heading = `// Written by vite-plugin-cinch from the exports of the project's Cinch modules. Don't edit it.
`;

/**
 * @param {{ file: string, interface: Interface }[]} modules `file` is the name without folders
 */
export function declarations(modules) {
  const sorted = modules.toSorted((a, b) => (a.file < b.file ? -1 : 1));
  return [heading, ...sorted.map(declareModule)].join("\n");
}

/** @param {{ file: string, interface: Interface }} module */
function declareModule({ file, interface: { handles, functions } }) {
  const usesNumbers = functions.some(({ result }) => result.typescript === "Numbers");
  return `declare module "*/${file}?wasm" {
${handles.map((name) => `  export type ${name} = number & { readonly __handle: "${name}" };\n`).join("")}${
    usesNumbers
      ? `
  /** Numbers in the module's memory. Read \`view\` again after a call that can allocate, because
   *  the old view is empty once the memory has grown. */
  export interface Numbers {
    readonly view: Float32Array;
  }
`
      : ""
  }
  /** One copy of the module, with a memory of its own. */
  export interface Instance {
${functions.map(declareFunction).join("\n")}
    /** Lets go of the instance's memory. Every later use of it is an error. */
    dispose(): void;
  }

  /** Fetches and compiles the module, once for the page. */
  export function load(): Promise<{ instantiate(): Instance }>;
}
`;
}

/** @param {Interface["functions"][number]} declared */
function declareFunction({ name, docs, parameters, result }) {
  const list = parameters.map(({ name, type }) => `${name}: ${type.typescript}`).join(", ");
  const comment =
    docs.length > 1
      ? `    /**\n${docs.map((line) => `     * ${line}`.trimEnd()).join("\n")}\n     */\n`
      : docs.map((line) => `    /** ${line} */\n`).join("");
  return `${comment.replaceAll("*/ ", "* / ")}    ${name}(${list}): ${result.typescript};`;
}
