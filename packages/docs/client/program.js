/**
 * Running the examples of a page, which were compiled from Cinch to WebAssembly. This function is used
 * in a worker of the browser, which receives its source code, and in `tools/interactive.mjs`. It
 * therefore doesn't depend on anything else.
 *
 * The program isn't trusted. It can't do anything apart from calling the functions in `page`, and
 * there are limits for its size, its memory and its output. The time is limited by the caller.
 */
export function machine() {
  const limits = { module: 16e6, memoryPages: 512, tableSize: 10_000, input: 20_000, output: 200_000 };
  const problem = (kind, more) => Object.assign(new Error(kind), { kind, ...more });

  /** Uncompress a program, and compile it. */
  async function compiled(packed) {
    const parts = [], reader = new Response(packed).body.pipeThrough(new DecompressionStream("gzip")).getReader();
    let size = 0;
    for (let next; !(next = await reader.read()).done;) {
      parts.push(next.value);
      if ((size += next.value.length) > limits.module) throw problem("large");
    }
    // In WebKit, a `Blob` can't be read in a worker with a `data:` address.
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    if (!isLimited(bytes)) throw problem("large");
    return WebAssembly.compile(bytes);
  }

  /**
   * Whether there is one memory, with a maximum size of 32 MB, and nothing that needs a lot of memory
   * apart from it: at most one table, which has a maximum size, and only functions of numbers as types.
   */
  function isLimited(bytes) {
    let at = 8, hasMemory = false;
    const number = () => {
      let sum = 0;
      for (let factor = 1; ; factor *= 128) {
        const byte = bytes[at++];
        sum += (byte & 127) * factor;
        if (!(byte > 127)) return sum;
      }
    };
    const every = (isRight) => {
      for (let left = number(); left > 0; left--) if (!isRight()) return false;
      return true;
    };
    const isNumber = () => bytes[at] >= 0x7b && bytes[at++] <= 0x7f;
    const isAtMost = (size) => number() === 1 && number() <= size && number() <= size;
    // The sections for types, tables and memories
    const rules = {
      1: () => every(() => bytes[at++] === 0x60 && every(isNumber) && every(isNumber)),
      4: () => number() === 1 && bytes[at++] === 0x70 && isAtMost(limits.tableSize),
      5: () => hasMemory = number() === 1 && isAtMost(limits.memoryPages),
    };
    while (at < bytes.length) {
      const section = bytes[at++], size = number(), end = at + size;
      if (rules[section] && !rules[section]()) return false;
      at = end;
    }
    return hasMemory;
  }

  /** The value of a string or a number that is written as in Cinch, or `undefined` if it isn't valid. */
  function valueOf(literal) {
    try {
      if (!literal.startsWith('"')) {
        const plain = literal.trim().replaceAll("_", "");
        return /^0[xbo]/i.test(plain) ? String(BigInt(plain)) : plain;
      }
      const inside = literal.slice(1, -1);
      if (!/^(?:[^\\]|\\(?:[nrt\\"']|u\{[\da-fA-F]{1,6}\}))*$/.test(inside)) return undefined;
      const text = inside.replace(/\\(?:u\{([\da-fA-F]+)\}|(.))/g, (_, code, sign) =>
        code ? String.fromCodePoint(parseInt(code, 16)) : ({ n: "\n", r: "\r", t: "\t" })[sign] ?? sign);
      return text.isWellFormed() ? text : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The result as text, after the output of the example itself. HTML is marked by `tools/html.cinch`:
   * there is a control character before it, after it, and after its source.
   */
  function shown(said, result) {
    const parts = result.split("\u001d");
    if (!said && parts.length === 4 && !parts[0] && !parts[3]) return { html: parts[1], text: parts[2] };
    return { text: said && result === "()" ? said : said + parts.filter((_, at) => at % 3 !== 2).join("") };
  }

  const kinds = ["text", "natural", "whole", "decimal"];

  /** Run an example with these strings and numbers. The result also contains the kind of each one. */
  async function run(module, number, literals) {
    const values = literals.map(valueOf), wrong = values.findIndex((value) => value?.includes("\u001f") ?? true);
    if (wrong >= 0) throw problem("invalid", { at: wrong });
    let left = new TextEncoder().encode([number, ...values, "."].join("\u001f"));
    if (left.length > limits.input) throw problem("long");
    let exports, output = "";
    const found = [], decoder = new TextDecoder();
    const bytesOf = (word) => new Uint8Array(exports.memory.buffer, Number(exports.cinch_bytes_data(word)), Number(exports.cinch_bytes_len(word)));
    const page = {
      __wrap_cinch_io_write(word) {
        output += decoder.decode(bytesOf(word));
        if (output.length > limits.output) throw problem("long");
        return 0n;
      },
      __wrap_cinch_io_read(most) {
        const part = left.subarray(0, Number(most));
        left = left.subarray(part.length);
        if (!part.length) return 0n;
        const word = exports.cinch_bytes_new_uninit(BigInt(part.length));
        bytesOf(word).set(part);
        return word;
      },
      page_value(at, kind, isValid) {
        if (!isValid || !(Number(at) in values)) throw problem("invalid", { at: Number(at) });
        found[Number(at)] = kinds[Number(kind)];
        return 0n;
      },
    };
    // The functions of an operating system aren't available.
    const missing = (name) => () => { throw problem("missing", { name }); };
    const env = Object.fromEntries(WebAssembly.Module.imports(module).map(({ name }) => [name, page[name] ?? missing(name)]));
    try {
      ({ exports } = await WebAssembly.instantiate(module, { env }));
      exports.main(0, 0);
    } catch (error) {
      if (error.kind) throw error;
      // The class of the error for too much recursion is different in Firefox.
      throw problem(error instanceof RangeError || error.name === "InternalError" ? "deep" : "failed", { cause: error });
    }
    const [said, result = ""] = output.split("\u001f");
    return { ...shown(said, result), kinds: found };
  }

  return { compiled, run };
}
