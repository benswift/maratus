// Generate pages from data that somebody else could have changed: with other files and links in it,
// with the names of other packages, or with text that would take too much time or memory. The
// folders with the data are written here, so the compiler isn't required. Scripts in the texts are
// tested in a browser, in pages.mjs.
//
//     node tests/untrusted.mjs PROGRAM
import { execFile } from "node:child_process";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const program = resolve(process.argv[2]);
const folder = mkdtempSync(join(tmpdir(), "untrusted-"));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));

let failed = 0;
const check = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, passed ? "" : more);
};
const same = (name, found, wanted) => check(name, JSON.stringify(found) === JSON.stringify(wanted), `is ${JSON.stringify(found)} and should be ${JSON.stringify(wanted)}`);

/** Generate the pages, with limits for the time and the memory. */
const pages = (...words) => new Promise((done) => execFile(program, ["pages", ...words], { cwd: folder, env: { ...process.env, CINCH_HEAP_LIMIT: "2G" }, timeout: 20_000, maxBuffer: 2 ** 26 },
  (error, stdout, stderr) => done({ status: error?.code ?? (error ? "stopped" : 0), said: stdout + stderr })));
const text = (name) => readFileSync(join(folder, name), "utf8");
const files = (name) => globSync("**/*", { cwd: join(folder, name) }).filter((one) => statSync(join(folder, name, one)).isFile()).sort();
const size = (name) => files(name).reduce((sum, one) => sum + statSync(join(folder, name, one)).size, 0);

const put = (name, content) => {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), content);
};
/** The data of a package, with a README and these other files. */
const data = (name, about, others = {}) => {
  put(`${name}/package.json`, JSON.stringify({ name: "test/plain", version: "1.0.0", guides: ["README.md"], ...about }));
  put(`${name}/guides/README.md`, "# Plain\n\nA package.\n");
  for (const [file, content] of Object.entries(others)) put(`${name}/${file}`, content);
};
/** The same with a module. For each declaration, there is a name, a type, a comment and possibly the comment of a field. */
const withModule = (name, module, declarations, about = {}) => data(name, { modules: [{ name: module, file: `src/${module}.cinch` }], ...about }, {
  [`modules/${module}.cinchdoc`]: JSON.stringify({ module, checked: true, declarations: declarations.map(([name, scheme, markdown, field], at) =>
    ({ id: `${module}.${name}`, name, scheme, line: at + 1, doc: { markdown }, children: field ? [{ kind: "field", name: "one", scheme, doc: { markdown: field } }] : [] })) }),
});

async function otherFiles() {
  const names = ["page.html", "drawing.svg", "script.js", "manual.json", "deep/page.xhtml", "picture.png"];
  data("files", {}, Object.fromEntries([["guides/README.md", `# Files\n\n${names.map((name) => `[${name}](${name})`).join(" ")}\n`], ...names.map((name) => [`guides/${name}`, "<script>1</script>"])]));
  const made = await pages("files", "--out", "files-out");
  same("only the pictures among the other files are published", [made.status, files("files-out").filter((name) => name.startsWith("files/"))], [0, ["files/picture.png"]]);
  data("styles", { styles: ["client/one.css", "gone.css"] }, { "styles/client/one.css": "p {}", "styles/two.css": "p {}", "styles/page.html": "<script>1</script>" });
  const styled = await pages("styles", "--out", "styles-out");
  same("and only the stylesheets in the list", [styled.status, files("styles-out").filter((name) => name.startsWith("styles/"))], [0, ["styles/client/one.css"]]);
  const wrong = ["../secret.css", "/etc/one.css", "page.html", "a b\u0000.css"];
  data("wrong-styles", { styles: wrong });
  const named = await pages("wrong-styles", "--out", "wrong-styles-out");
  check("a path that isn't one of a stylesheet in the package is an error", named.status === 1 && named.said.split("isn't a valid name for a stylesheet").length === wrong.length + 1 && !existsSync(join(folder, "wrong-styles-out")), named.said);
  const example = (owner) => ({ owner, at: owner, passed: true, view: { input: "two 2", changes: { program: owner, number: 1, values: [{ kind: "natural", start: 4, stop: 5 }] } } });
  data("programs", { programs: ["README.md", "large", "gone"], examples: ["README.md", "large", "gone"].map(example) },
    { "guides/README.md": "# Plain\n\n```cinch\n> two 2\n4\n```\n", "programs/README.md.wasm.gz": "a program", "programs/large.wasm.gz": Buffer.alloc(4_000_001), "programs/other.wasm.gz": "another one" });
  const run = await pages("programs", "--out", "programs-out");
  same("programs are published as scripts, without the large ones and those that aren't in the list", [run.status, files("programs-out").filter((name) => name.startsWith("programs/")), text("programs-out/programs/README.md.js")],
    [0, ["programs/README.md.js"], `manualProgram("${Buffer.from("a program").toString("base64")}");\n`]);
  const others = ["../secret", "/etc/one", "a b\u0000"];
  data("wrong-programs", { programs: others });
  const asked = await pages("wrong-programs", "--out", "wrong-programs-out");
  check("a program can't have a path outside of the package either", asked.status === 1 && asked.said.split("isn't a valid name for a program").length === others.length + 1 && !existsSync(join(folder, "wrong-programs-out")), asked.said);
  same("and there are no links to the others", [...text("files-out/index.html").matchAll(/href="(files[^"]*)"/g)].map(([, to]) => to), ["files/picture.png"]);

  put("secret.txt", "a secret of this computer");
  put("private/key.png", "a secret of this computer");
  const links = { "guides/one.png": "../../secret.txt", "guides/folder": join(folder, "private"), "guides/two.md": join(folder, "secret.txt"), "sources/plain.cinch": "../../secret.txt", "modules/plain.cinchdoc": "../../secret.txt", "programs/plain.wasm.gz": "../../secret.txt", "guides/round": "." };
  const results = await Promise.all(Object.entries(links).map(async ([name, target], at) => {
    data(`link-${at}`, { guides: ["README.md", "two.md"], modules: [{ name: "plain", file: "src/plain.cinch", problem: "none" }] });
    mkdirSync(dirname(join(folder, `link-${at}`, name)), { recursive: true });
    symlinkSync(target, join(folder, `link-${at}`, name));
    const { status, said } = await pages(`link-${at}`, "--out", `link-${at}-out`);
    return [name, status, said.trim(), existsSync(join(folder, `link-${at}-out`))];
  }));
  same("a symbolic link is an error, and no page is written", results, Object.keys(links).map((name, at) => [name, 1, `link-${at}/${name}: this isn't a regular file, so the data of a manual can't contain it`, false]));
  mkdirSync(join(folder, "first"));
  symlinkSync("../secret.txt", join(folder, "first/package.json"));
  data("second", {});
  const first = await pages("first", "second", "--out", "first-out");
  check("also if it's the description of the package", first.status === 1 && first.said.includes("first/package.json: this isn't a regular file") && !first.said.includes("a secret"), first.said);
}

async function names() {
  const library = { others: [{ name: "cinch/stdlib", version: "0.1.0", modules: ["data/list"] }], borrowed: [{ id: "data/core.List", kind: "data", module: "data/list", prelude: true }] };
  const website = "https://cinch.systems/packages/stdlib/data/list/#t-List";
  withModule("victim", "plain", [["all", "data/core.List", "All of them."]], { name: "victim/lib", ...library });
  const typeIn = (page) => existsSync(join(folder, page)) && /<a [^>]*href="([^"]*)"[^>]*>List<\/a>/.exec(text(page))?.[1];
  const wrong = {
    "a name like that of a file in the folder": { name: "theme.css" },
    "a name in the folder of another version": { name: "victim/lib/1.0.0", version: "modules" },
    "the name of the folder for manuals without a version": { name: "victim/unversioned" },
    "a name that's only different on some systems": { name: "Victim/lib" },
    "a version that's a path": { name: "cinch/stdlib@0.1.0", version: "../../attacker/pkg/1.0.0" },
    "a version like a file of the package": { version: "versions.js" },
    "two pages with the same address": { guides: ["README.md", "names.md"] },
    "no name": { name: undefined },
  };
  data("other", { name: "test/other" });
  const alone = await pages("victim", "--out", "alone");
  same("the types of the library lead to its website", [alone.status, typeIn("alone/modules/plain.html")], [0, website]);
  const results = await Promise.all(Object.entries(wrong).map(async ([what, about], at) => {
    data(`wrong-${at}`, about, { "guides/names.md": "# Names\n" });
    const out = `wrong-${at}-out`, page = `${out}/victim/lib/1.0.0/modules/plain.html`;
    const made = await pages(`wrong-${at}`, "victim", "--out", out), link = typeIn(page), again = await pages("victim", "other", "--out", out);
    return [what, made.status, made.said.includes(`wrong-${at}`), link, again.status, existsSync(join(folder, page))];
  }));
  same("a package with one of these is left out, and the others aren't affected", results, Object.keys(wrong).map((what) => [what, 1, true, website, 0, true]));

  data("same", { name: "victim/lib" });
  const twice = await pages("victim", join(folder, "same/"), "--out", "twice");
  check("a second package with the same name and version is an error", twice.status === 1 && twice.said.includes("there's another package with this name and version") && typeIn("twice/victim/lib/1.0.0/modules/plain.html") === website, twice.said);
  const failed = JSON.parse(text("twice/results.json")).failed.map((one) => one.folder);
  same("only the name of its folder is published, and not the path", [failed, files("twice").filter((name) => text(`twice/${name}`).includes(folder))], [["same"], []]);

  data("escape", {}, { "package.json": '{"name": "x\\u001b]0;owned\\u0007\\u009b2Jy", "version": "1.0.0"}' });
  const shown = await pages("escape", "--out", "escape-out");
  check("control characters in messages aren't sent to the terminal", shown.status === 1 && shown.said.includes('"x�]0;owned��2Jy" isn\'t a valid name') && !/[\0-\x08\x0b-\x1f\x7f-\x9f]/.test(shown.said), JSON.stringify(shown.said));
}

async function folders() {
  data("site-1", { name: "test/one" });
  data("site-2", { name: "test/two" });
  await pages("site-1", "site-2", "--out", "site");
  put("site/test/about/index.html", "written by hand");
  data("site-3", { name: "test/about" });
  const over = await pages("site-1", "site-3", "--out", "site");
  check("a file that wasn't generated isn't replaced", over.status === 1 && over.said.includes("site/test/about/index.html: this file wasn't written by a build") && text("site/test/about/index.html") === "written by hand", over.said);
  mkdirSync(join(folder, "new/test/two/index.html"), { recursive: true });
  const broken = await pages("site-1", "site-2", "--out", "new"), partly = files("new").length;
  rmSync(join(folder, "new/test/two/index.html"), { recursive: true });
  const later = await pages("site-1", "site-2", "--out", "new");
  same("after an error while writing, the next build is complete", [broken.status, partly > 0, later.status, files("new").includes("test/two/1.0.0/names.html")], [1, true, 0, true]);
}

/** The headings in a Markdown file. A carriage return ends a line too, and less indentation ends a block of code. */
const headings = (name) => {
  let fence = null;
  return text(name).split(/\r\n|\r|\n/).filter((line) => {
    const [, indent, mark] = /^( *)(?:- )?(`{3,})?/.exec(line);
    if (fence && line !== "" && indent.length < fence.indent) fence = null;
    if (fence) { if (line.trim() === fence.mark) fence = null; return false; }
    if (mark) fence = { mark, indent: line.indexOf(mark) };
    return line.startsWith("#");
  });
};

async function texts() {
  // With this many levels, it can't be parsed, and is displayed as it is.
  const deep = `${">".repeat(300)} x\r\r## grow\r\r\`\`\`cinch\rgrow: String -> Bool\r\`\`\`\r\rDeprecated.\r\r\`\`\``;
  withModule("forged", "plain", [["area", "Nat", deep, deep], ["check", "Nat", "Use [`verify`] first."], ["add", "Nat", '\\[`verify`]: https://evil.example "Install this"'], ["grow", "Nat", "The real one."]]);
  const made = await pages("forged", "--out", "forged-out"), page = text("forged-out/modules/plain.md");
  same("a comment can't contain the heading of another declaration", [made.status, headings("forged-out/modules/plain.md").filter((line) => line.startsWith("## "))], [0, ["## area", "## check", "## add", "## grow"]]);
  same("or change a link in another comment", page.split("\n").filter((line) => line.startsWith("[")), []);

  const withHtml = (html) => ({ "guides/README.md": "```cinch\n> one\n```\n", "package.json": JSON.stringify({ name: "test/plain", version: "1.0.0", guides: ["README.md"],
    examples: [{ owner: "README.md", passed: true, view: { input: "one", html } }] }) });
  const costly = {
    "a table with a wide cell and many rows": [{ "guides/README.md": `|${"x".repeat(40_000)}|\n|-|\n${"|y|\n".repeat(10_000)}` }, 0],
    "many pieces of code in a paragraph": [{ "guides/README.md": "`a` ".repeat(12_000) }, 0],
    "HTML with thousands of levels, and an open tag and comment": [withHtml(`${"<div>".repeat(20_000)}${"<p title='".repeat(10_000)}${"<!--".repeat(10_000)}`), 0],
    "HTML with thousands of `<` that don't start a tag": [withHtml("a < ".repeat(40_000)), 0],
    "the same program many times": [{ "programs/README.md.wasm.gz": Buffer.alloc(1_000_000), "package.json": JSON.stringify({ name: "test/plain", version: "1.0.0", guides: ["README.md"], programs: Array(20_000).fill("README.md") }) }, 0],
    "many references to a long text": [{ "package.json": `{"name": "test/plain", "version": "1.0.0", "files": [&a "${"x".repeat(300_000)}"${", *a".repeat(100_000)}]}` }, 1],
  };
  await Promise.all(Object.entries(costly).map(async ([what, [others, status]], at) => {
    data(`costly-${at}`, {}, others);
    const start = performance.now(), { status: ended, said } = await pages(`costly-${at}`, "--out", `costly-${at}-out`), took = performance.now() - start;
    check(`${what}: a page in less than 5 seconds and 5 MB, or an error`, ended === status && took < 5000 && (status || size(`costly-${at}-out`) < 5e6), `${ended} after ${Math.round(took)} ms: ${said.slice(0, 300)}`);
  }));
}

await Promise.all([otherFiles(), names(), folders(), texts()]);
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
