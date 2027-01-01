// Test the strings and numbers in examples that a reader can change. The manual of tests/fields is
// generated and tested in Chrome and Firefox. After that, there are manuals with data that somebody
// else could have changed: with programs that never end, need too much memory or return scripts.
//
//     node tests/fields.mjs PROGRAM
import { execFile } from "node:child_process";
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { chrome } from "../../../tests/tools/chrome.mjs";
import { firefox, whichFirefox } from "../../../tests/tools/firefox.mjs";
import { machine } from "../client/program.js";

const program = resolve(process.argv[2]);
// Firefox on Ubuntu is a snap, in which the system's folder for temporary files can't be accessed.
const cache = process.env.MARATUS_CACHE || tmpdir();
mkdirSync(cache, { recursive: true });
const folder = mkdtempSync(join(cache, "fields-"));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));

let failed = 0;
const check = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, passed ? "" : more);
};
const same = (name, found, wanted) => check(name, JSON.stringify(found) === JSON.stringify(wanted), `is ${JSON.stringify(found, null, 1)} and should be ${JSON.stringify(wanted, null, 1)}`);

const docs = (env, ...words) => new Promise((done) => execFile(program, words, { cwd: folder, env: { ...process.env, ...env }, maxBuffer: 2 ** 26 },
  (error, stdout, stderr) => done({ status: error?.code ?? 0, said: stdout + stderr })));
const text = (name) => readFileSync(join(folder, name), "utf8");
const json = (name) => JSON.parse(text(name));
const put = (name, content) => {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), content);
};

/** Serve a folder below /some/where/, and record the paths of all requests. */
async function serving(root) {
  const asked = [], kinds = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost"), file = join(root, relative("/some/where", decodeURIComponent(pathname)));
    asked.push(pathname.replace("/some/where/", ""));
    if (!pathname.startsWith("/some/where/") || !existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { root: `http://127.0.0.1:${server.address().port}/some/where/`, asked, stop: () => server.close() };
}

// Reading

/** The values that can be changed in each example, by the name of the declaration or guide. */
function changeable(about) {
  const found = {};
  for (const { owner, view } of about.examples) {
    const code = Buffer.from(view?.input ?? "");
    (found[owner] ??= []).push(view?.changes?.values.map(({ start, stop, kind }) => `${kind} ${code.subarray(start, stop)}`) ?? null);
  }
  return found;
}

async function reading() {
  // A compiler without a runtime for a browser, and one that only has the runtime
  const real = process.env.CINCH_HOME, [home, half] = ["without", "half"].map((name) => join(folder, name));
  for (const one of [home, half]) {
    mkdirSync(one);
    for (const name of readdirSync(real)) if (name !== "wasm") symlinkSync(join(real, name), join(one, name));
  }
  mkdirSync(join(half, "wasm"));
  symlinkSync(join(real, "wasm/libcinchruntime.a"), join(half, "wasm/libcinchruntime.a"));
  const source = join(import.meta.dirname, "fields");
  cpSync(source, join(folder, "one"), { recursive: true, filter: (file) => !file.endsWith("/build") });
  put("one/package.toml", text("one/package.toml").replace("../../../..", resolve(source, "../../../..")));
  put("two/package.toml", 'schema = 2\nname = "test/two"\nversion = "1.0.0"\n');
  put("two/src/two.cinch", '-- | Sizes.\nexport double\n\n-- | Twice as much.\n--\n--   > double 4\n--   8\ndouble: Nat -> Nat\ndouble size = 2 * size\n');
  const [made, without] = await Promise.all([docs({}, "one", "--out", "out"),
    docs({ CINCH_HOME: home }, "two", "--out", "without-out").then(async (made) => ({
      made, checked: await docs({ CINCH_HOME: home }, "check", "two"), partly: await docs({ CINCH_HOME: half }, "two", "--out", "partly-out"),
    }))]);
  same("the manual is generated without errors", [made.status, made.said.trim().split("\n").length, json("out/manual.json").examples.failed], [0, 1, []]);
  const about = json("out.work/data/package.json");
  same("strings and numbers in expressions can be changed", changeable(about), {
    "limits.turned": [["natural 10"]], "limits.stacked": [["natural 3"]], "limits.doubled": [["natural 2", 'text "ab"']], "limits.waited": [["natural 0"]], "limits.marked": [['text "<b>"']],
    "orders.form": [['text "fig"']], "orders.fits": [["natural 1000"]], "places.is-there": [null],
    shop: [['text "fig"', "natural 3", 'text "pear"', "natural 4"]], "shop.shelf": [["natural 12"]], "shop.total": [null, ['text "plum"', "natural 1"]],
    "shop.label": [['text "a \\"b\\"\\n"', "natural 1_000"]], "shop.tag": [['text "fig & co"', "natural 3"]], "shop.half": [["decimal 5.0"]], "shop.sign": [["whole -4", "whole 0"], ["whole -7"]], "shop.next": [["whole 41"]],
    "shop.shared": [null], "shop.quarter": [null], "shop.closed": [null],
    "README.md": [["natural 3"], ['text "red"', "natural 5", "natural 0"]],
  });
  same("there's a program for each page with such examples", [about.programs, globSync("**/*", { cwd: join(folder, "out/programs") }).sort()], [["limits", "orders", "shop", "README.md"], ["README.md.js", "limits.js", "orders.js", "shop.js"]]);
  const { compiled, run } = machine(), shop = await compiled(readFileSync(join(folder, "out.work/data/programs/shop.wasm.gz")));
  const given = (owner, ...literals) => run(shop, about.examples.find((one) => one.owner === owner).view.changes.number, literals).then(({ text }) => text, ({ kind }) => kind);
  same("the program itself also tests whether a value has the right form", await Promise.all(["2.5", "-2.5", "1.5.", "1.", ".5", "-", "", "2"].map((one) => given("shop.half", one))), ["1.25", "-1.25", ...Array(6).fill("invalid")]);
  same("the same for whole numbers", [await given("shop.shelf", "7"), ...await Promise.all(["-7", "", "7.0", "a"].map((one) => given("shop.shelf", one)))], ["a shelf for 7", ...Array(4).fill("invalid")]);
  const limits = await compiled(readFileSync(join(folder, "out.work/data/programs/limits.wasm.gz"))), marked = about.examples.find((one) => one.owner === "limits.marked").view.changes.number;
  same("and for the escapes in a text", await Promise.all(["\\u{e9}\\n\\'", "\\u{D800}", "\\u{110000}", "\\x", "\\u{1f}"].map((one) => run(limits, marked, [`"${one}"`]).then(({ text }) => text, ({ kind }) => kind))), ['é\n\'"é\\n\'"', ...Array(4).fill("invalid")]);
  const withRights = (name) => globSync("**/*.html", { cwd: join(folder, name) }).filter((file) => /wasm-unsafe-eval|worker-src/.test(text(`${name}/${file}`))).sort();
  same("WebAssembly is only allowed on these pages", withRights("out"), ["index.html", "modules/limits.html", "modules/orders.html", "modules/shop.html"]);
  check("the Markdown version is the same as in the comment", text("out/modules/shop.md").includes('> map sign [-4, 0]\n["minus", ""]\n> sign (-7)\n"minus"\n'), text("out/modules/shop.md"));
  check("without a runtime for a browser, there's a message, and nothing can be changed", without.made.status === 0 && without.made.said.includes(`there's no ${home}/wasm/libcinchruntime.a`)
    && !withRights("without-out").length && !existsSync(join(folder, "without-out/programs")) && text("without-out/modules/two.html").replace(/<[^>]+>/g, "").includes("double 4"), without.made.said);
  check("the same if one of the other tools is missing", without.partly.status === 0 && without.partly.said.includes("Readers can't change the values in the examples of two: ") && !withRights("partly-out").length && existsSync(join(folder, "partly-out/modules/two.html")), without.partly.said);
  same("it isn't needed for checking the examples", [without.checked.status, without.checked.said], [0, "1 example passed, no problems\n"]);
}

// Changing

/** The result of an example, or the message in its place. `at` is its number in the part with this ID. */
const shown = (id, at) => {
  const result = document.querySelectorAll(`${id} .result`)[at], message = result.querySelector(".problem:not([hidden])");
  return (message ?? result.querySelector("code")).textContent.trim();
};

/** Select a field with the mouse, and write something in place of its value. */
async function write(page, id, at, words) {
  await page.run((id, at) => {
    const all = [...document.querySelectorAll(`${id} .value`)];
    for (const one of document.querySelectorAll("[data-chosen]")) delete one.dataset.chosen;
    all[at].dataset.chosen = "";
  }, id, at);
  await page.click("[data-chosen]");
  await page.run(() => getSelection().selectAllChildren(document.querySelector("[data-chosen]")));
  if (words) await page.type(words);
  else await page.press("Backspace");
}

/** Wait until this is the result of an example. Otherwise, return the one after 8 seconds. */
async function result(page, id, wanted, at = 0) {
  await page.until(`(id, at, wanted) => (${shown})(id, at) === wanted`, { given: [id, at, wanted], limit: 8000 }).catch(() => {});
  return page.run(shown, id, at);
}

const messages = {
  deep: "This needs more stack than there is in a browser.",
  failed: "The example ended with an error, or needs more memory than there is here.",
  invalid: "This value isn't possible here.",
  long: "This is too long to be displayed here.",
  missing: "This depends on a function that doesn't exist in a browser.",
  slow: "Stopped after two seconds.",
  unavailable: "The program for this example can't be loaded.",
  natural: "Write a whole number without a sign, such as 3.",
  text: "For a backslash, write two of them.",
};

async function changing(browser, root, where, asked) {
  const page = await browser.open(root + "modules/shop.html", { width: 1300, height: 900 });
  const gives = async (what, id, at, words, wanted, which = 0) => {
    await write(page, id, at, words);
    same(`${where}: ${what}`, await result(page, id, wanted, which), wanted);
  };
  same(`${where}: the values are fields with names`, await page.run(() => [...document.querySelectorAll("#v-label .value")].map((one) => [one.textContent, one.role, one.ariaLabel])),
    [['a \\"b\\"\\n', "textbox", "Text 1 of 2 in the example"], ["1_000", "textbox", "Number 2 of 2 in the example"]]);
  same(`${where}: this is explained after the first one`, await page.run(() => [...document.querySelectorAll(".remark")].filter((one) => one.textContent.startsWith("You can change")).map((one) => one.previousElementSibling.querySelectorAll(".value").length)), [4]);
  if (asked) check(`${where}: the program isn't loaded before somebody selects a field`, !asked.some((name) => name.startsWith("programs/")), asked.join(" "));
  await gives("a text, with quotation marks", "#v-label", 0, 'Zoë "1"', '["Zoë \\"1\\": 1000"]');
  await gives("a natural number", "#v-label", 1, "42", '["Zoë \\"1\\": 42"]');
  await gives("no text at all", "#v-label", 0, "", '[": 42"]');
  await gives("a negative number, with the sign from a text", "#v-sign", 1, "−5", '["minus", "minus"]');
  await gives("a decimal number, without the decimal places", "#v-half", 0, "3", "1.5");
  await gives("a result with an instance of Show", "#v-shelf", 0, "7", "a shelf for 7");
  await gives("a number with 30 digits", "#v-shelf", 0, "123456789012345678901234567890", "a shelf for 123456789012345678901234567890");
  await gives("a number that's too large for its type", "#v-next", 0, "99999999999999999999", messages.invalid);
  await gives("other examples aren't affected", "#v-sign", 2, "8", '"plus"', 1);
  same(`${where}: and neither are those without fields`, await page.run(() => ["#v-total", "#v-shared", "#v-quarter", "#v-closed"].map((id) => document.querySelectorAll(`${id} .value`).length)), [2, 0, 0, 0]);

  await write(page, "#v-tag", 0, "<i>plum</i>");
  const source = '<ul class="items">\n  <li>&lt;i&gt;plum&lt;/i&gt;: <b>3</b></li>\n</ul>';
  same(`${where}: HTML is displayed in the frame, with its source`, [await result(page, "#v-tag", source), await page.run(() => document.querySelector("#v-tag iframe").contentDocument.querySelector("li").textContent)], [source, "<i>plum</i>: 3"]);
  await page.click("#v-tag .reset");
  same(`${where}: after a reset, it's the original one`, [await result(page, "#v-tag", source.replace("&lt;i&gt;plum&lt;/i&gt;", "fig &amp; co")), await page.run(() => {
    const frame = document.querySelector("#v-tag iframe"), inside = frame.contentDocument;
    return [inside.querySelector("li").textContent, Math.abs(inside.body.getBoundingClientRect().bottom - frame.clientHeight) <= 1, document.querySelector("#v-tag .value").textContent, document.activeElement === document.querySelector("#v-tag .result"), document.querySelector("#v-tag .reset").hidden];
  })], [source.replace("&lt;i&gt;plum&lt;/i&gt;", "fig &amp; co"), ["fig & co: 3", true, "fig & co", true, true]]);

  await gives("a value that isn't a number", "#v-shelf", 0, "many", messages.natural);
  same(`${where}: the message belongs to the field, and is announced`, await page.run(() => {
    const field = document.querySelector("#v-shelf .value");
    return [field.ariaInvalid, document.getElementById(field.getAttribute("aria-describedby")).textContent, document.querySelector("[role=status]").textContent];
  }), ["true", messages.natural, messages.natural]);
  await gives("the correct one after it", "#v-shelf", 0, "5", "a shelf for 5");
  same(`${where}: the field is valid again`, await page.run(() => { const field = document.querySelector("#v-shelf .value"); return [field.ariaInvalid, field.getAttribute("aria-describedby"), document.querySelector("[role=status]").textContent]; }), [null, null, "Result: a shelf for 5"]);
  await gives("a single backslash", "#v-label", 0, "C:\\dir", messages.text);
  await write(page, "#v-label", 0, "one");
  await page.press("Enter");
  same(`${where}: Enter doesn't start a new line`, [await result(page, "#v-label", '["one: 42"]'), await page.run(() => document.querySelector("#v-label .value").textContent)], ['["one: 42"]', "one"]);
  await page.run(() => {
    const field = document.querySelector("#v-label .value"), paste = new Event("paste", { bubbles: true, cancelable: true });
    paste.clipboardData = { getData: () => "a\r\nb\n" };
    getSelection().selectAllChildren(field);
    field.dispatchEvent(paste);
  });
  same(`${where}: pasted lines are written as in a string`, [await result(page, "#v-label", '["a\\nb: 42"]'), await page.run(() => document.querySelector("#v-label .value").textContent)], ['["a\\nb: 42"]', "a\\nb"]);

  // The clipboard of this computer isn't changed.
  const copied = async (id) => {
    await page.run(() => { window.copied = null; navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
    await page.click(`${id} .copy`);
    await page.until(() => window.copied !== null);
    return page.run(() => window.copied);
  };
  if (await page.run(() => matchMedia("(any-hover: hover)").matches)) {
    await write(page, "#v-half", 0, "-1.5");
    same(`${where}: the code is copied with the new values, and brackets if they're needed`, [await copied("#v-half"), await copied("#v-sign")], ["half (-1.5)", "map sign [-4, (-5)]\n\nsign (8)"]);
  }
  same(`${where}: there are no messages in the console`, page.problems, []);

  await page.go(root + "modules/limits.html");
  await gives("a program that takes too long is stopped", "#v-turned", 0, "100000000000", messages.slow);
  await gives("and can then be used again", "#v-turned", 0, "11", "746");
  await gives("too many nested calls", "#v-stacked", 0, "3000000", messages.deep);
  await gives("too much output", "#v-doubled", 0, "17", messages.long);
  await gives("too much memory", "#v-doubled", 0, "30", messages.failed);
  await gives("a function of the operating system", "#v-waited", 0, "1", messages.missing);
  await gives("a result with HTML in it is a text", "#v-marked", 0, "<img src=x>", '<img src=x>"<img src=x>"');
  check(`${where}: and there is no such element`, await page.run(() => !document.querySelector("#v-marked img")));
  await gives("no text in the only field", "#v-marked", 0, "", '""');
  await page.go(root + "index.html");
  await gives("in a guide, where definitions are above the example", "#Content", 0, "8", '"fig: 8"');
  await gives("a value from a condition", "#Content", 1, "blue", "0", 1);
  await page.close();
}

/** In a browser without the required features, and if a program is missing, the original results are still there. */
async function lacking(browser) {
  cpSync(join(folder, "out"), join(folder, "lost"), { recursive: true });
  rmSync(join(folder, "lost/programs/shop.js"));
  const page = await browser.open(), address = pathToFileURL(join(folder, "lost/modules/shop.html")).href;
  await page.go(address);
  await write(page, "#v-shelf", 0, "7");
  same("if the program is missing, there's a message", await result(page, "#v-shelf", messages.unavailable), messages.unavailable);
  await page.click("#v-shelf .reset");
  same("and the original result can be displayed again", await result(page, "#v-shelf", "a shelf for 12"), "a shelf for 12");
  await page.before(() => { delete Uint8Array.fromBase64; });
  await page.go(address + "#v-shelf");
  await page.navigate(address);
  await page.until(() => document.readyState === "complete" && !Uint8Array.fromBase64);
  same("in an older browser, there are no fields, and nothing is said about them", await page.run(() => [document.querySelectorAll(".value").length, document.querySelector("#v-shelf .result").textContent.trim(), document.body.textContent.includes("You can change")]), [0, "a shelf for 12", false]);
  await page.close();
}

// Programs and positions that somebody else could have changed

const size = (number) => number < 128 ? [number] : [(number % 128) | 128, ...size(Math.floor(number / 128))];
const list = (parts) => [...size(parts.length), ...parts.flat()];
const name = (words) => list([...Buffer.from(words)].map((one) => [one]));

/**
 * A program in WebAssembly with the same functions as one of ours. `body` is the code of `main`, and
 * `output` is in its memory, so that `write` prints it.
 */
function assembled({ body = [], output = "", memories = [[1, 1, 16]], tables = [], types = [], others = [] }) {
  // Constants have a sign, which is the second bit of their last byte.
  const signed = (number) => number < 64 ? [number] : [(number % 128) | 128, ...signed(Math.floor(number / 128))];
  const words = [...Buffer.from(output)], constant = (number) => [0x42, ...signed(number)];
  const part = (id, content) => [id, ...size(content.length), ...content];
  const code = (...instructions) => { const all = [0, ...instructions.flat(), 0x0b]; return [...size(all.length), ...all]; };
  const imported = ["__wrap_cinch_io_write", ...others].map((one) => [...name("env"), ...name(one), 0, 1]), at = imported.length;
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...part(1, list([[0x60, 2, 0x7f, 0x7f, 1, 0x7f], [0x60, 1, 0x7e, 1, 0x7e], ...types])), ...part(2, list(imported)), ...part(3, list([[0], [1], [1], [1]])),
    ...(tables.length ? part(4, list(tables)) : []), ...part(5, list(memories)),
    ...part(7, list([...["main", "cinch_bytes_data", "cinch_bytes_len", "cinch_bytes_new_uninit"].map((one, number) => [...name(one), 0, at + number]), [...name("memory"), 2, 0]])),
    ...part(10, list([code(body, [0x41, 0]), code(constant(16)), code(constant(words.length)), code(constant(0))])),
    ...(words.length ? part(11, list([[0, 0x41, 16, 0x0b, ...size(words.length), ...words]])) : []),
  ]);
}
const call = (number) => [0x42, 0, 0x10, number, 0x1a], forever = (...inside) => [0x03, 0x40, ...inside, 0x0c, 0, 0x0b];
const elsewhere = "https://example.invalid", connected = `<link rel="preconnect" href="${elsewhere}">`;
const hostile = `<img src="x" onerror="parent.hurt = 1"><script>parent.hurt = 1</script><p>new</p><img src="${elsewhere}/b.png">${connected}<iframe srcdoc='${connected}'></iframe>`;
const signs = { start: "\u001f\u001d", end: "\u001d" };

const programs = {
  "never-ends.md": [assembled({ body: forever() }), messages.slow],
  "needs-memory.md": [assembled({ body: forever(0x41, 1, 0x40, 0, 0x1a) }), messages.slow],
  "has-no-limit.md": [assembled({ memories: [[0, 1]] }), messages.unavailable],
  "has-a-large-limit.md": [assembled({ memories: [[1, 1, ...size(65536)]] }), messages.unavailable],
  "has-two-memories.md": [assembled({ memories: [[1, 1, 16], [0, 1]] }), messages.unavailable],
  "has-a-small-table.md": [assembled({ body: call(0), output: "\u001f1", tables: [[0x70, 1, 1, 1]] }), "1"],
  "has-a-large-table.md": [assembled({ tables: [[0x70, 1, 1, ...size(1_000_000)]] }), messages.unavailable],
  "has-a-table-that-can-grow.md": [assembled({ tables: [[0x70, 0, 1]] }), messages.unavailable],
  "has-two-tables.md": [assembled({ tables: [[0x70, 1, 1, 1], [0x70, 1, 1, 1]] }), messages.unavailable],
  "has-arrays.md": [assembled({ types: [[0x5e, 0x7e, 1]] }), messages.unavailable],
  "expands.md": [new Uint8Array(200e6), messages.unavailable],
  "is-broken.md": [Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 5, 200), messages.unavailable],
  "prints.md": [assembled({ body: forever(...call(0)), output: "x".repeat(1000) }), messages.long],
  "asks.md": [assembled({ body: call(1), others: ["fetch"] }), messages.missing],
  "returns-scripts.md": [assembled({ body: call(0), output: `${signs.start}${hostile}${signs.end}the source${signs.end}` }), "the source"],
};
/** Positions in code such as `one "é" 2`. */
const positions = ["text:4-8 natural:9-10", "text:4-8 text:9-10", "natural:4-8", "text:5-7", "text:4-7", "text:8-4", "text:4-800", "natural:9-10 text:4-8", "text:4-8 text:4-8", "natural:0-3", "whole:9-10 decimal:9-10", `text:4-8 natural:${2 ** 60}-${2 ** 61}`];

async function others(browser, other) {
  const values = (words) => words.split(" ").filter(Boolean).map((one) => { const [kind, start, stop] = one.split(/[:-]/); return { kind, start: Number(start), stop: Number(stop) }; });
  const example = (owner, input, words, about = {}) => ({ owner, at: owner, passed: true, view: { input, changes: { program: owner, number: 1, values: values(words) }, ...about } });
  const codes = positions.map((_, at) => `${at < 10 ? "one" : "two"} "é" ${at % 10}`), long = [100, 101].map((count) => `all${" 0".repeat(count)}`);
  put("bad/package.json", JSON.stringify({
    name: "test/bad", version: "1.0.0", guides: ["README.md", ...Object.keys(programs)], programs: ["README.md", ...Object.keys(programs)],
    examples: [
      ...positions.map((one, at) => example("README.md", codes[at], one)),
      example("README.md", 'six "a"', "", { changes: { program: "gone.md", number: 1, values: values("text:4-7") } }),
      ...long.map((code) => example("README.md", code, [...code.matchAll(/0/g)].map(({ index }) => `natural:${index}-${index + 1}`).join(" "))),
      ...Object.keys(programs).map((name) => example(name, 'one "a"', "text:4-7", name === "returns-scripts.md" ? { html: "<p>old</p>" } : {})),
    ],
  }));
  put("bad/guides/README.md", `# Positions\n\n${[...codes, 'six "a"', ...long].map((one) => `\`\`\`cinch\n> ${one}\n"usual"\n\`\`\`\n`).join("\n")}`);
  put("bad/programs/README.md.wasm.gz", gzipSync(assembled({})));
  for (const [name, [code]] of Object.entries(programs)) {
    put(`bad/guides/${name}`, `# ${name}\n\n\`\`\`cinch\n> one "a"\n${name === "returns-scripts.md" ? "" : '"usual"\n'}\`\`\`\n`);
    put(`bad/programs/${name}.wasm.gz`, gzipSync(code));
  }
  const made = await docs({}, "pages", "bad", "--out", "bad-out");
  check("pages are generated for programs that weren't checked", made.status === 0, made.said);
  const root = pathToFileURL(join(folder, "bad-out")).href + "/";
  for (const [where, one] of [["Chrome", browser], ["Firefox", other]]) {
    if (!one) continue;
    const page = await one.open(root + "index.html");
    same(`${where}: there are only fields at the positions of strings and numbers`, await page.run(() => [...document.querySelectorAll(".result")].map((one) => [...one.previousElementSibling.querySelectorAll(".value")].map((field) => field.textContent).join(" "))), ["é 0", ...Array(positions.length).fill(""), "0 ".repeat(100).trim(), ""]);
    same(`${where}: and no errors because of the others`, page.problems, []);
    await page.close();
    // In Firefox, each page has a process of its own, so only three are open at once.
    const waiting = Object.entries(programs);
    await Promise.all([1, 2, 3].map(async () => {
      for (let next; (next = waiting.shift());) {
        const [name, [, wanted]] = next;
        const page = await one.open(root + name.replace(".md", ".html"));
        await page.run(() => document.querySelector("iframe")?.contentDocument.addEventListener("securitypolicyviolation", ({ effectiveDirective, blockedURI }) => (window.blocked ??= []).push(`${effectiveDirective} ${blockedURI}`)));
        await page.run(() => { const field = document.querySelector(".value"); field.focus(); getSelection().selectAllChildren(field); document.execCommand("insertText", false, "b"); });
        same(`${where}: a program that ${name.replace(".md", "").replaceAll("-", " ")}`, await result(page, "#Content", wanted), wanted);
        if (name === "returns-scripts.md") {
          await new Promise((done) => setTimeout(done, 200));
          same(`${where}: these scripts aren't run`, await page.run(() => [window.hurt ?? null, document.querySelector("iframe").contentDocument.querySelector("p").textContent]), [null, "new"]);
          same(`${where}: and nothing is requested from other sites`, await page.run(() => [window.blocked?.filter((one) => !one.startsWith("script-src")), document.querySelector("iframe").contentDocument.querySelectorAll("body link, [srcdoc]").length]), [[`img-src ${elsewhere}/b.png`], 0]);
        }
        await page.close();
      }
    }));
  }
}

// Chrome has no mouse in a virtual machine, unless this is set.
const browser = await chrome({ flags: ["--blink-settings=availableHoverTypes=2,primaryHoverType=2,availablePointerTypes=4,primaryPointerType=4"] }), other = whichFirefox() && await firefox();
if (!other) console.log("Firefox wasn't found, so the pages are only tested in Chrome. Set FIREFOX to use one");
try {
  await Promise.all([reading(), others(browser, other)]);
  const root = pathToFileURL(join(folder, "out")).href + "/";
  await Promise.all([["Chrome", browser], ["Firefox", other]].map(async ([name, one]) => {
    if (!one) return;
    await changing(one, root, `${name}, from a disk`);
    const server = await serving(join(folder, "out"));
    await changing(one, server.root, `${name}, in a folder of a site`, server.asked);
    server.stop();
  }));
  await lacking(browser);
} finally {
  await browser.close();
  await other?.close();
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
