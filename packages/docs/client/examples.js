// Examples with strings and numbers that a reader can change. The examples of each page were compiled
// to WebAssembly when the manual was made. Their program is loaded when a reader selects one of the
// values, and runs in a worker.
//
// In the generated script, this code is after `program.js` and `search.js`.

// The programs

/** The code of a worker. The content security policy of the page also applies to it. */
const workerCode = `data:text/javascript,${encodeURIComponent(`
const { compiled, run } = (${machine})();
let program;
onmessage = async ({ data: { packed, number, literals } }) => {
  try {
    if (packed) program = await compiled(Uint8Array.fromBase64(packed));
    postMessage(packed ? {} : await run(program, number, literals));
  } catch ({ kind = "failed", at }) {
    postMessage({ problem: kind, at });
  }
};`)}`;

/** The answer of a worker. If there is none within this time, the worker is stopped. */
const answerOf = (worker, question, milliseconds) => new Promise((done) => {
  const late = setTimeout(() => { worker.terminate(); done({ problem: "slow" }); }, milliseconds);
  worker.onmessage = ({ data }) => { clearTimeout(late); done(data); };
  worker.postMessage(question);
});

/** A program is a script, because files can't be fetched by a page that was opened from a disk. */
globalThis.manualProgram = (packed) => { document.currentScript.packed = packed; };
const loadProgram = (address) => new Promise((done, failed) => {
  const script = made("script", { src: address });
  script.onload = () => { script.remove(); done(script.packed); };
  script.onerror = () => { script.remove(); failed(new Error(`${address} is missing`)); };
  document.head.append(script);
});

const workers = new Map();
/** The worker for the program at this address, which is started when it's needed for the first time. */
function workerFor(address) {
  const start = async () => {
    const packed = await loadProgram(address), worker = new Worker(workerCode);
    const { problem } = await answerOf(worker, { packed }, 20_000);
    if (problem) throw new Error(`${address} can't be run: ${problem}`);
    return worker;
  };
  if (!workers.has(address)) workers.set(address, start());
  return workers.get(address);
}

let previous = Promise.resolve();
/** Run an example after the previous one, unless its result isn't needed any more at that time. */
const runExample = (address, number, literals, isNeeded) => previous = previous.then(async () => {
  if (!isNeeded()) return {};
  const answer = await workerFor(address).then((worker) => answerOf(worker, { number, literals }, 2000), () => ({ problem: "unavailable" }));
  if (answer.problem === "slow" || answer.problem === "unavailable") workers.delete(address);
  return answer;
});

const problems = {
  deep: "This needs more stack than there is in a browser.",
  failed: "The example ended with an error, or needs more memory than there is here.",
  invalid: "This value isn't possible here.",
  long: "This is too long to be displayed here.",
  missing: "This depends on a function that doesn't exist in a browser.",
  slow: "Stopped after two seconds.",
  unavailable: "The program for this example can't be loaded.",
};

// The fields

const valueKinds = {
  text: { label: "Text", is: /^(?:[^\\]|\\(?:[nrt\\"']|u\{[\da-fA-F]{1,6}\}))*$/, wrong: "For a backslash, write two of them." },
  natural: { label: "Number", is: /^(?:0(?:x[\da-fA-F_]+|b[01_]+|o[0-7_]+)|\d[\d_]*)$/, wrong: "Write a whole number without a sign, such as 3." },
  whole: { label: "Number", is: /^(?:0(?:x[\da-fA-F_]+|b[01_]+|o[0-7_]+)|-?\d[\d_]*)$/, wrong: "Write a whole number, such as 3 or -3." },
  decimal: { label: "Number", is: /^-?\d[\d_]*\.\d[\d_]*$/, wrong: "Write a number such as 1.5." },
};

/** What a reader has written as it has to be in Cinch code, without quotation marks, or `undefined`. */
function inCode(kind, written) {
  const signs = { '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t" };
  const number = written.trim().replace("−", "-");
  const code = kind === "text" ? written.replace(/\\[^]|["\n\r\t]/g, (sign) => signs[sign] ?? sign)
    : kind === "decimal" ? number.replace(/^(-?\d+)\.?$/, "$1.0") : number;
  return valueKinds[kind].is.test(code) ? code : undefined;
}

const fieldCode = (field) => inCode(field.dataset.kind, field.textContent);

/**
 * The code in an element as it can be used in a program. A negative number has to be in brackets, for
 * example if it's an argument, unless the one that was there before was also negative.
 */
function codeIn(element) {
  const copy = element.cloneNode(true);
  for (const field of copy.querySelectorAll(".value")) {
    const { kind, usual } = field.dataset, code = fieldCode(field) ?? field.textContent;
    field.textContent = kind !== "text" && code.startsWith("-") && !usual.startsWith("-") ? `(${code})` : code;
  }
  return copy.textContent.trimEnd();
}

/** A part of the text in an element. */
function rangeIn(element, start, stop) {
  const range = new Range(), nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let node; (node = nodes.nextNode()); at += node.length) {
    if (at <= start && start < at + node.length) range.setStart(node, start - at);
    if (at < stop && stop <= at + node.length) range.setEnd(node, stop - at);
  }
  return range;
}

/**
 * Replace the values at these positions in some code by fields. A position such as `text:6-9` is in
 * bytes. All of this is from the data for the manual, which isn't trusted, so there are no fields if
 * one of the values isn't a string or a number of this kind, or if there are more than 100.
 */
function fieldsIn(code, positions) {
  const text = code.textContent, bytes = new TextEncoder().encode(text), places = positions.split(" ");
  if (places.length > 100) return [];
  const before = (at) => new TextDecoder().decode(bytes.subarray(0, at)).length;
  const values = places.map((position) => {
    const [, kind, start, stop] = /^(\w+):(\d+)-(\d+)$/.exec(position) ?? [], quote = kind === "text" ? 1 : 0;
    return { kind, start: before(Number(start)) + quote, stop: before(Number(stop)) - quote };
  });
  const isRight = ({ kind, start, stop }, at) => Object.hasOwn(valueKinds, kind) && (values[at - 1]?.stop ?? 0) <= start && start <= stop
    && inCode(kind, text.slice(start, stop)) === text.slice(start, stop) && (kind !== "text" || (text[start - 1] === '"' && text[stop] === '"'));
  if (!values.every(isRight)) return [];
  return values.map((value, at) => [value, at]).reverse().map(([{ kind, start, stop }, at]) => {
    const range = rangeIn(code, start, stop), usual = range.toString();
    const field = made("span", {
      class: "value", contenteditable: "plaintext-only", role: "textbox", spellcheck: "false", autocapitalize: "off", autocorrect: "off",
      "aria-label": `${valueKinds[kind].label}${values.length > 1 ? ` ${at + 1} of ${values.length}` : ""} in the example`, "data-kind": kind, "data-usual": usual,
      // On a phone, there's no minus sign on the keyboard for numbers.
      ...(kind === "natural" ? { inputmode: "numeric" } : {}),
    }, usual);
    range.deleteContents();
    range.insertNode(field);
    return field;
  }).reverse();
}

// The results

/** Code with the colours of the theme. */
function coloured(text, patterns) {
  if (text.length > 20_000) return [text];
  const pattern = new RegExp(Object.entries(patterns).map(([name, one]) => `(?<${name}>${one.source})`).join("|"), "gs");
  const parts = [];
  let at = 0;
  for (const { 0: found, index, groups } of text.matchAll(pattern)) {
    parts.push(text.slice(at, index), made("span", { class: `hl-${Object.keys(groups).find((name) => groups[name] !== undefined)}` }, found));
    at = index + found.length;
  }
  return [...parts, text.slice(at)];
}
const inCinch = { string: /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/, constant: /\b[A-Z][\w-]*/, number: /(?<![\w-])-?\d[\w.]*/, property: /\b[a-z][\w-]*(?= = )/ };
const inHtml = { comment: /<!--.*?-->/, tag: /<\/?[\w-]+|(?<=["\w\s])\/?>/, string: /(?<==)"[^"]*"/, property: /(?<=\s)[\w:-]+(?==")/ };

/** Display some HTML in the frame for a result. Scripts can't run there, because of its `sandbox`. */
function showIn(frame, content) {
  frame.contentDocument.body.replaceChildren(...content);
  // The height of the frame is adjusted to the new elements.
  frame.dispatchEvent(new Event("load"));
}

/**
 * The elements in some HTML. A `<link>` can make the browser connect to a server in spite of the policy
 * of the frame, and the name of the server could contain what the reader has written.
 */
function elementsOf(html) {
  const isPage = /^\s*<(?:!doctype|html)/i.test(html);
  const { body } = new DOMParser().parseFromString(isPage ? html : `<section>${html}</section>`, "text/html");
  for (const one of body.querySelectorAll("link")) one.remove();
  for (const one of body.querySelectorAll("[srcdoc]")) one.removeAttribute("srcdoc");
  return [...body.childNodes];
}

/** Run an example again when a reader changes one of its values. */
function withFields(result, fields, number) {
  const address = new URL(result.dataset.program, document.baseURI).href, example = Number(result.dataset.example);
  const frame = result.querySelector("iframe"), shown = result.querySelector(":scope > :is(pre, details)"), output = shown.querySelector("code");
  const message = made("p", { class: "problem", id: `Problem-${number}`, hidden: "" }), back = made("button", { type: "button", class: "reset", hidden: "" }, "Reset");
  result.append(message, back);
  result.tabIndex = -1;
  const usual = { output: [...output.childNodes] };

  /** Display a result, the message if there is none, or the original result. */
  const show = ({ text, html, problem, at }) => {
    const wrong = fields[at];
    message.textContent = !problem ? "" : problem === "invalid" && wrong && fieldCode(wrong) === undefined ? valueKinds[wrong.dataset.kind].wrong : problems[problem] ?? problems.failed;
    message.hidden = !problem;
    shown.hidden = Boolean(problem);
    result.toggleAttribute("data-problem", Boolean(problem));
    for (const field of fields) {
      if (problem && field === wrong) for (const [name, value] of [["aria-invalid", "true"], ["aria-describedby", message.id]]) field.setAttribute(name, value);
      else for (const name of ["aria-invalid", "aria-describedby"]) field.removeAttribute(name);
    }
    if (!problem) {
      output.replaceChildren(...(text === undefined ? usual.output : coloured(text, frame ? inHtml : inCinch)));
      if (frame && (html !== undefined || usual.page)) {
        usual.page ??= [...frame.contentDocument.body.childNodes];
        showIn(frame, html === undefined ? usual.page : elementsOf(html));
      }
    }
    status.textContent = problem ? message.textContent : frame ? "The result has changed." : `Result: ${output.textContent.slice(0, 300)}`;
  };

  let turn = 0, later;
  const isUsual = () => fields.every((field) => field.textContent === field.dataset.usual);
  const update = async () => {
    clearTimeout(later);
    const mine = ++turn, codes = fields.map(fieldCode), wrong = codes.indexOf(undefined);
    let answer = {};
    if (!isUsual() && wrong >= 0) answer = { problem: "invalid", at: wrong };
    else if (!isUsual()) {
      result.ariaBusy = "true";
      answer = await runExample(address, example, codes.map((code, at) => fields[at].dataset.kind === "text" ? `"${code}"` : code), () => mine === turn);
    }
    // There can be a newer value in the meantime.
    if (mine !== turn) return;
    result.ariaBusy = null;
    show(answer);
  };

  for (const field of fields) {
    field.addEventListener("focus", () => { workerFor(address).catch(() => workers.delete(address)); });
    // A value isn't wrong while it's still being written.
    field.addEventListener("input", () => {
      back.hidden = isUsual();
      clearTimeout(later);
      later = setTimeout(update, fieldCode(field) === undefined ? 1000 : 150);
    });
    field.addEventListener("beforeinput", (event) => {
      if (event.inputType !== "insertParagraph" && event.inputType !== "insertLineBreak") return;
      event.preventDefault();
      update();
    });
    // Line breaks are pasted as they're written in a string. Undoing that needs `execCommand`.
    field.addEventListener("paste", (event) => {
      const pasted = event.clipboardData.getData("text/plain");
      if (!/[\n\r]/.test(pasted)) return;
      event.preventDefault();
      document.execCommand("insertText", false, pasted.trimEnd().replace(/\r\n?|\n/g, "\\n"));
    });
  }
  back.addEventListener("click", () => {
    for (const field of fields) field.textContent = field.dataset.usual;
    back.hidden = true;
    result.focus();
    update();
  });
}

if (globalThis.WebAssembly && Uint8Array.fromBase64 && made("span", { contenteditable: "plaintext-only" }).contentEditable === "plaintext-only") {
  let number = 0;
  for (const result of document.querySelectorAll(".result[data-program]")) {
    const fields = fieldsIn(result.previousElementSibling.querySelector("code"), result.dataset.values);
    if (!fields.length) continue;
    withFields(result, fields, ++number);
    if (number === 1) result.closest(".example").after(made("p", { class: "remark" }, "You can change the values in the fields. The result is computed in your browser."));
  }
}
