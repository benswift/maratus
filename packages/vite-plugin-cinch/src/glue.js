// The JavaScript that an import of a Cinch module becomes.

/** @import { Interface } from "./interface.js" */

/**
 * @param {object} options
 * @param {string} options.file for messages
 * @param {Interface} options.interface
 * @param {string} options.runtime where runtime.js is
 * @param {{ url: string } | { bytes: Uint8Array }} options.binary the path of the asset for a
 *   browser, or the binary itself for code that runs on a server or in a test
 */
export function glue({ file, interface: { functions }, runtime, binary }) {
  const results = Object.fromEntries(
    functions.map(({ name, result }) => [name, result.conversion]),
  );
  const [setup, source] =
    "url" in binary
      ? [`import url from ${JSON.stringify(`${binary.url}?url&no-inline`)};\n`, "() => fetch(url)"]
      : [
          "",
          `() => Uint8Array.from(atob(${JSON.stringify(Buffer.from(binary.bytes).toString("base64"))}), (byte) => byte.charCodeAt(0))`,
        ];
  return `import { loader } from ${JSON.stringify(runtime)};
${setup}
export const load = loader(${JSON.stringify(file)}, ${source}, ${JSON.stringify(results)});
`;
}
