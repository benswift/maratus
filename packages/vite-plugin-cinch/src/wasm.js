// Read the imported and exported functions of a WebAssembly binary, with their types. The result of
// `WebAssembly.Module.exports` only contains their names.

/**
 * @typedef {{ parameters: string[], results: string[] }} FunctionType
 */

const types = new Map([
  [0x7f, "i32"],
  [0x7e, "i64"],
  [0x7d, "f32"],
  [0x7c, "f64"],
  [0x7b, "v128"],
]);

/**
 * @param {Uint8Array} bytes
 * @returns {{ imports: string[], exports: Map<string, FunctionType> }}
 */
export function readBinary(bytes) {
  let at = 8;
  const number = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = bytes[at++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
  };
  const text = () => {
    const length = number();
    at += length;
    return new TextDecoder().decode(bytes.subarray(at - length, at));
  };
  /** @template T @param {() => T} item @returns {T[]} */
  const list = (item) => Array.from({ length: number() }, item);
  const valueType = () => types.get(bytes[at++]) ?? "reference";
  const limits = () => {
    const flags = bytes[at++];
    number();
    if (flags & 1) number();
  };

  /** @type {FunctionType[]} */
  let signatures = [];
  /** @type {number[]} */
  const functions = [];
  /** @type {string[]} */
  const imports = [];
  /** @type {Map<string, number>} */
  const exported = new Map();

  while (at < bytes.length) {
    const section = bytes[at++];
    const size = number();
    const end = at + size;
    if (section === 1) {
      signatures = list(() => {
        at++;
        return { parameters: list(valueType), results: list(valueType) };
      });
    } else if (section === 2) {
      list(() => {
        text();
        const name = text();
        const kind = bytes[at++];
        if (kind === 0) functions.push(number());
        else if (kind === 1) {
          at++;
          limits();
        } else if (kind === 2) limits();
        else at += 2;
        imports.push(name);
      });
    } else if (section === 3) functions.push(...list(number));
    else if (section === 7) {
      list(() => {
        const name = text();
        const kind = bytes[at++];
        const index = number();
        if (kind === 0) exported.set(name, index);
      });
    }
    at = end;
  }
  return {
    imports,
    exports: new Map([...exported].map(([name, index]) => [name, signatures[functions[index]]])),
  };
}
