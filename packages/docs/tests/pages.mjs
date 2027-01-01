// Test the manual of tests/package, which intentionally contains errors, links to files outside the
// package, and scripts in its texts. The package is read with the compiler, the pages are
// generated, and then tested in Chrome and Firefox. The same is done for tests/markup, which
// contains examples with HTML.
//
//     node tests/pages.mjs PROGRAM
import { execFile, execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chrome, whichChrome } from "../../../tests/tools/chrome.mjs";
import { firefox, whichFirefox } from "../../../tests/tools/firefox.mjs";

const program = resolve(process.argv[2]);
const here = import.meta.dirname, home = process.env.CINCH_HOME;
const folder = mkdtempSync(join(tmpdir(), "manual-"));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));

let failed = 0;
const check = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, passed ? "" : more);
};
const same = (name, found, wanted) => check(name, JSON.stringify(found) === JSON.stringify(wanted), `is ${JSON.stringify(found)} and should be ${JSON.stringify(wanted)}`);

/** Run the program until it ends. */
const docs = (...words) => docsIn(here, ...words);
const docsIn = (cwd, ...words) => docsWith({}, cwd, ...words);
const docsWith = (env, cwd, ...words) => new Promise((done) => execFile(program, words, { cwd, env: { ...process.env, ...env }, maxBuffer: 2 ** 26 },
  (error, stdout, stderr) => done({ status: error?.code ?? 0, said: stdout + stderr })));

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const files = (root) => globSync("**/*", { cwd: root }).filter((name) => statSync(join(root, name)).isFile()).sort();

// A copy, with a link to a file outside the package that must not be published.
const source = join(folder, "package"), data = join(folder, "data"), out = join(folder, "out"), markup = join(folder, "markup");
cpSync(join(here, "package"), source, { recursive: true });
writeFileSync(join(folder, "secret.md"), "# A secret of this computer\n");
writeFileSync(join(folder, "secret.png"), readFileSync(join(source, "docs/square.png")));
symlinkSync("../../secret.md", join(source, "docs/linked.md"));
symlinkSync("../../secret.png", join(source, "docs/linked.png"));

async function reading() {
  // The folder for the data doesn't exist yet.
  const read = await docsIn(folder, "read", "package", "--out", "data");
  check("the data of the package is generated", read.status === 0, read.said);
  const about = json(join(data, "package.json"));
  same("the name and version are those of the manifest", [about.name, about.version], ["test/shapes", "1.2.0"]);
  same("the revision is that of the compiler", about.compiler, readFileSync(join(here, "../../../tools/cinch-revision"), "utf8").trim());
  const problems = Object.fromEntries(about.modules.map(({ name, problem }) => [name, problem]));
  check("an error in a module, with the position", problems["shapes/broken"]?.startsWith("src/shapes/broken.cinch:5:9: this is a String, and an Int is needed here"), problems["shapes/broken"]);
  check("a module that depends on it is also left out", problems["shapes/above"]?.includes("shapes/broken"), problems["shapes/above"]);
  same("the other modules are included", [problems.shapes, problems["shapes/round"], problems["shapes/plain"]], [null, null, null]);
  same("examples run", about.examples.map(({ owner, name, passed }) => [owner, name, passed]), [["shapes.area", "", true], ["shapes.area", "square", true], ["shapes.corner", "wrong", false], ["shapes.described", "misspelt", false]]);
  same("a section with a misspelt name is an error", about.examples[3].said, 'there\'s no section "expected"');
  const names = files(data);
  check("no files outside the package are read", !names.some((name) => /secret|linked/.test(name)), names.join(" "));
  check("the path of the package isn't on any page", !names.some((name) => readFileSync(join(data, name), "utf8").includes(folder)));

  const shapes = json(join(data, "modules/shapes.cinchdoc"));
  const one = (name) => shapes.declarations.find((found) => found.name === name);
  same("all exports of the module are included", shapes.declarations.filter(({ kind }) => kind !== "instance").map(({ name }) => name).sort(),
    ["Box", "Circle", "Corner", "HasArea", "Riddle", "Shape", "area", "corner", "described", "grow", "riddle", "twice", "undocumented"]);
  same("the content of a type that is only exported by name isn't displayed", [one("Corner").children, one("Corner").hides], [[], true]);
  same("a type with a comment for each part", one("Box").children.map(({ name, scheme, doc }) => [name, scheme, doc.markdown.slice(0, 11)]), [["width", "F64", "How wide it"], ["height", "F64", "How high it"]]);
  same("a type from another module has the ID from that module", one("Circle").id, "shapes/round.Circle");
  check("without a comment, there's none in the manual", !one("undocumented").doc);
  const round = json(join(data, "modules/shapes/round.cinchdoc")).declarations;
  const divided = json(join(data, "modules/shapes/plain.cinchdoc")).declarations.find((found) => found.name === "</>");
  same("an operator with a slash has a line and a comment", [divided.line, divided.doc?.markdown], [9, "The first number divided by the second one."]);
  same("only exported constructors are public", ["Shade", "Disc"].map((name) => round.find((found) => found.name === name)).map(({ children, hides }) => [children.map((part) => part.name), hides]), [[["Light"], true], [[], true]]);
}

/** All links and images in a folder of pages whose file or ID doesn't exist. */
function dangling(root) {
  const text = (name) => readFileSync(join(root, name), "utf8");
  const pages = files(root).filter((name) => name.endsWith(".html"));
  const ids = new Map(pages.map((name) => [name, new Set([...text(name).matchAll(/ id="([^"]*)"/g)].map(([, id]) => id))]));
  return pages.flatMap((name) => [...text(name).matchAll(/ (?:href|src|action)="([^"]*)"/g)].flatMap(([, written]) => {
    const address = new URL(written.replaceAll("&amp;", "&").replaceAll("&#39;", "'"), new URL(name, "http://manual/"));
    if (address.host !== "manual" || address.protocol === "data:") return [];
    if (written.startsWith("/")) return [`${name}: ${written} starts from the root`];
    const there = decodeURIComponent(address.pathname.slice(1)), id = decodeURIComponent(address.hash.slice(1));
    return existsSync(join(root, there)) && (!id || !ids.has(there) || ids.get(there).has(id)) ? [] : [`${name}: ${written}`];
  }));
}

const twice = (name, root) => {
  const ids = [...readFileSync(join(root, name), "utf8").matchAll(/ id="([^"]*)"/g)].map(([, id]) => id);
  return ids.filter((id, at) => ids.indexOf(id) !== at).map((id) => `${name}: ${id}`);
};

async function making() {
  const made = await docs("pages", data, "--out", out);
  check("the pages are generated", made.status === 0, made.said);
  const manual = json(join(out, "manual.json"));
  same("the modules, and the numbers of names, comments and examples, are in manual.json", [manual.modules, manual.names, manual.documented, manual.examples.passed, manual.examples.failed.map(({ owner }) => owner)],
    [["shapes", "shapes/round", "shapes/plain"], 18, 16, 2, ["shapes.corner", "shapes.described"]]);
  same("and also the modules with errors", manual.refused.map((one) => one.module), ["shapes/broken", "shapes/above"]);
  same("there are no broken links", dangling(out), []);
  const circle = /<section class="entry" id="t-Circle">.*?<\/section>/s.exec(readFileSync(join(out, "modules/shapes/round.html"), "utf8"))?.[0];
  check("the other modules that export a name are listed", circle?.includes('Also in <a href="../shapes.html">shapes</a>'), circle);
  const shapes = readFileSync(join(out, "modules/shapes.html"), "utf8");
  const blocks = [...shapes.split('<section class="entry"')[0].matchAll(/<pre.*?<\/pre>/gs)].map(([block]) => block);
  same("the lines of an indented block in a comment are preserved", blocks.map((block) => plain(block).trim()), ["import shapes (Shape, area)\nimport shapes/round as round", "sides  name\n4      square"]);
  same("it's highlighted if it's Cinch", blocks.map((block) => marks(block).length > 0), [true, false]);
  check("the paragraphs of a list item are preserved", /<p>a corner<\/p>\s*<p>Nobody can see into it\.<\/p>\s*<ol>/.test(shapes), shapes.slice(shapes.indexOf("Shapes have"), shapes.indexOf("Shapes have") + 400));
  same("all IDs on a page are unique", files(out).filter((name) => name.endsWith(".html")).flatMap((name) => twice(name, out)), []);
  const report = readFileSync(join(out, "report.html"), "utf8");
  for (const lost of ["docs/gone.md", "../../secret.md", "../../secret.png", "docs/drawing.svg"]) check(`the report has the link to ${lost}`, report.includes(lost));
  const start = readFileSync(join(out, "index.html"), "utf8");
  same("a link to a module leads to its page, or to the source of a line or a private module", [...start.matchAll(/<a href="([^"]*)">(?:a module|a line in it|a private one)</g)].map(([, to]) => to),
    ["modules/shapes.html", "source/shapes.html#L20", "source/shapes/hidden.html"]);
  const beside = (name) => [...readFileSync(join(out, name), "utf8").matchAll(/<a rel="(prev|next)" href="([^"]*)">(.*?)<\/a>/g)].map(([, ...one]) => one.join(" "));
  same("there are links between the guides in the order of the menu", ["index.html", "docs/guide.html", "docs/about.html", "docs/deep/note.html", "changelog.html"].map(beside), [
    [], ["next about.html Next: About areas"], ["prev guide.html Previous: Using shapes", "next deep/note.html Next: A note"], ["prev ../about.html Previous: About areas"], []]);
  check("a link to another file of the package isn't in the report, although it has no address", !report.includes("package.toml") && start.includes("\nthe manifest, something"), /<p><a[^>]*>The guide.*?<\/p>/s.exec(start)?.[0]);
  const names = files(out);
  check("there are no files from outside the package", !names.some((name) => /secret|linked/.test(name)), names.join(" "));
  same("the source of a private module is included if there's a link to it", ["shapes/hidden", "shapes/alone"].map((name) => names.includes(`source/${name}.html`)), [true, false]);
  const wrong = readFileSync(join(out, "source/shapes/broken.html"), "utf8");
  check("there are links from an error to the source, and back", report.includes('<a href="source/shapes/broken.html">') && wrong.includes('<a href="../../report.html">Has an error</a>'), wrong.slice(0, 2000));
  const again = await docs("pages", data, "--out", out);
  check("the same folder is used for the next build", again.status === 0, again.said);
  // The package can be in a subfolder of its repository, and there can be links to files in the
  // rest of it.
  const placed = join(folder, "placed"), there = join(folder, "placed-out");
  cpSync(data, placed, { recursive: true });
  const leads = async (from) => {
    writeFileSync(join(placed, "package.json"), JSON.stringify({ ...json(join(data, "package.json")), files: ["package.toml", "docs/gone.md", "../../secret.md"], source: { revision: "", ...from } }));
    const { status, said } = await docs("pages", placed, "--out", there);
    if (status) return said;
    return [...readFileSync(join(there, "index.html"), "utf8").matchAll(/<a href="(https:[^"]*)">(the manifest|something|out of)/g)].map(([, to]) => to);
  };
  const web = "https://example.org/blob/main";
  same("the target of a link to another file is this file in the repository", await leads({ address: `${web}/packages/more/shapes`, inside: "packages/more/shapes" }), ["packages/more/shapes/package.toml", "packages/more/shapes/docs/gone.md", "packages/secret.md"].map((name) => `${web}/${name}`));
  const near = [`${web}/shapes/package.toml`, `${web}/shapes/docs/gone.md`];
  same("a link out of the repository is removed", await leads({ address: `${web}/shapes`, inside: "shapes" }), near);
  same("and also a link out of the package, if the repository isn't known", await leads({ address: `${web}/shapes`, inside: "another" }), near);
  const taken = await docs("pages", data, "--out", source);
  check("a folder with other files isn't changed", taken.status !== 0 && existsSync(join(source, "package.toml")), taken.said);
}

/** A Markdown file without its code and the characters after a backslash, in which nothing has a meaning. */
function withoutCode(text) {
  let fence = null;
  const lines = text.split(/\r\n?|\n/).filter((line) => {
    const row = /^(?:\s|>|[-*] |\d+[.)] )*(`{3,})/.exec(line)?.[1];
    if (fence) {
      if (row && row.length >= fence.length && line.trim() === row) fence = null;
      return false;
    }
    fence = row ?? null;
    return !fence;
  });
  return lines.join("\n").replace(/\\[!-/:-@[-`{-~]|(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, "");
}

const headings = (text) => withoutCode(text).split("\n").filter((line) => /^#+ /.test(line)).map((line) => line.replace(/^#+ /, ""));

/** The links in the Markdown files below a folder that don't lead to a file, or to a heading in it. */
function danglingInMarkdown(root) {
  const text = (name) => readFileSync(join(root, name), "utf8");
  // As on GitHub, with a number after a duplicate name
  const ids = (name) => headings(text(name)).map((one) => one.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replaceAll(" ", "-"))
    .map((id, at, all) => { const before = all.slice(0, at).filter((one) => one === id).length; return before ? `${id}-${before}` : id; });
  return files(root).filter((name) => /\.(md|txt)$/.test(name)).flatMap((name) => [...withoutCode(text(name)).matchAll(/\]\((?:<([^>]*)>|([^)\s]*))/g)].flatMap(([, odd, usual]) => {
    const written = odd ?? usual, address = new URL(written, new URL(name, "http://manual/"));
    if (address.host !== "manual") return /^(https?|mailto):$/.test(address.protocol) ? [] : [`${name}: ${written}`];
    const there = decodeURIComponent(address.pathname.slice(1)), id = decodeURIComponent(address.hash.slice(1));
    const isKnown = !written.startsWith("/") && !there.endsWith(".html") && existsSync(join(root, there));
    return isKnown && (!id || !there.endsWith(".md") || /^L\d+$/.test(id) || ids(there).includes(id)) ? [] : [`${name}: ${written}`];
  }));
}

const words = (html) => plain(html).replace(/\s+/g, " ").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").trim();

/** The Markdown version of each page, for language models and other programs. */
async function markdown() {
  const names = files(out), text = (name) => readFileSync(join(out, name), "utf8");
  const pages = names.filter((name) => name.endsWith(".html") && name !== "report.html");
  const versions = pages.map((name) => name.replace(/html$/, "md"));
  same("there's a Markdown version of every page except the report", names.filter((name) => name.endsWith(".md")), versions.toSorted());
  same("each page has a link to it, also in the head", pages.filter((name, at) => {
    const address = versions[at].split("/").at(-1), page = text(name);
    return !page.includes(`<link rel="alternate" type="text/markdown" href="${address}">`) || !page.includes(`<a href="${address}">Markdown</a>`);
  }), []);
  same("there are no broken links in these files", danglingInMarkdown(out), []);
  const list = text("llms.txt");
  check("llms.txt starts with the name and a summary", list.startsWith("# test/shapes 1.2.0\n\n> Areas of shapes.\n"), list.slice(0, 200));
  check("the documentation of the standard library is linked", list.includes("isn't part of this manual. Its documentation is on [cinch.systems](https://cinch.systems/packages/stdlib/).\n"), list);
  same("the sections contain all guides and modules", list.split(/^## /m).slice(1).map((section) => [section.split("\n")[0], [...section.matchAll(/^- \[.*?\]\((.*?)\)/gm)].map(([, address]) => address)]), [
    ["Guides", ["index.md", "docs/guide.md", "docs/about.md", "docs/deep/note.md", "changelog.md"]],
    ["Modules", ["modules/shapes.md", "modules/shapes/round.md", "modules/shapes/plain.md"]],
  ]);
  check("code in a summary is displayed as code", text("names.md").includes("\n- `grow: F64 -> Circle -> Circle` in [shapes/round](modules/shapes/round.md#grow): A larger circle, from `area` elsewhere.\n")
    && readFileSync(join(out, "names.html"), "utf8").includes("<span>A larger circle, from <code>area</code> elsewhere.</span>"), /.*\bgrow\b.*/.exec(text("names.md"))?.[0]);
  check("there's a line for each name with its type", text("names.md").includes("\n- `area: Shape -> F64` in [shapes](modules/shapes.md#area): The area of a shape.\n"), text("names.md"));
  const source = readFileSync(join(data, "sources/shapes/round.cinch"), "utf8");
  check("the source of a module is included unchanged", text("source/shapes/round.md").includes(`\n\`\`\`cinch\n${source}\`\`\`\n`), text("source/shapes/round.md"));
  check("and the message of the compiler, if there's an error in it", text("source/shapes/broken.md").includes("\n```text\nsrc/shapes/broken.cinch:5:9: this is a String"), text("source/shapes/broken.md"));

  // The files are converted to pages again, as the guides of another package. The text of a comment
  // is then the same as on the original page.
  const again = join(folder, "again"), result = join(folder, "again-out");
  const modules = versions.filter((name) => name.startsWith("modules/"));
  mkdirSync(again);
  writeFileSync(join(again, "package.json"), JSON.stringify({ ...json(join(data, "package.json")), modules: [], examples: [], guides: modules }));
  for (const name of modules) cpSync(join(out, name), join(again, "guides", name));
  const made = await docs("pages", again, "--out", result);
  check("the files can be parsed as Markdown", made.status === 0, made.said);
  const title = (entry) => words(/<h2[^>]*>(.*?)<\/h2>/s.exec(entry)[1]);
  for (const name of modules.map((name) => name.replace(/md$/, "html"))) {
    const entries = [...text(name).matchAll(/<section class="entry".*?<\/section>/gs)].map(([entry]) => entry);
    const parts = readFileSync(join(result, name), "utf8").split("<main")[1].split(/(?=<h2)/).slice(1);
    same(`the names are the same in both versions of ${name}`, entries.map(title).filter((one) => !parts.some((part) => title(part) === one)), []);
    same("and also the types, the comments and the examples", entries.flatMap((entry) => {
      const copies = parts.filter((part) => title(part) === title(entry)).map(words);
      const texts = [...entry.matchAll(/<(p|h3|pre|code)(?: class="(?:signature|type)"| tabindex="0")?>(.*?)<\/\1>/gs)].map(([, , one]) => words(one));
      return texts.filter((one) => !copies.some((copy) => copy.includes(one))).map((one) => `${title(entry)}: ${one}`);
    }), []);
  }
}

const entities = { "&lt;": "<", "&gt;": ">", "&#34;": '"', "&#39;": "'", "&amp;": "&" };
const plain = (html) => html.replace(/<[^>]*>/g, "").replace(/&[^;]*;/g, (entity) => entities[entity] ?? entity);
/** The highlighted parts of some code, each with its kind before it. */
const marks = (html) => [...html.matchAll(/<span class="hl-([a-z]+)">(.*?)<\/span>/gs)].map(([, kind, text]) => `${kind} ${plain(text)}`);

/** Syntax highlighting of Cinch code. */
async function colours() {
  const painted = join(folder, "painted"), there = join(folder, "painted-out");
  cpSync(data, painted, { recursive: true });
  writeFileSync(join(painted, "sources/shapes/plain.cinch"), `-- A page
#[inline(never)]
title: forall a. Name a -> Html
title (Name first) = html!{
  <!-- {no} -->
  <h1 class="a {b}" id={key One}>{"}" <> first}</h1> or }

rows: List Row -> Live
rows all = live!{ <ul>@for row in {all} { <li phx-key={row.id}>in #{case row of
  Row n -> "}"}</li> } @if {any new all} { <b/> } @else { @{none} }</ul> }
`);
  writeFileSync(join(painted, "guides/README.md"), `# Shapes

\`\`\`cinch
import shapes (area)

main = do
  size <- measured …
  Ok size
\`\`\`

\`\`\`cinch
size <- measured (Square 2)
"é" <> shown size
\`\`\`

\`\`\`
size <- measured (Square 2)
\`\`\`

\`\`\`cinch
this isn't Cinch ( at all: "
\`\`\`

\`\`\`cinch
import shapes (area)

size <- measured (Square 2)

"é" <> shown size
\`\`\`
`);
  const made = await docs("pages", painted, "--out", there);
  check("pages with all types of code blocks are generated", made.status === 0, made.said);
  const text = (name) => readFileSync(join(there, name), "utf8");
  const source = (name) => /<pre tabindex="0"><code>(.*)<\/code><\/pre>/s.exec(text(`source/${name}.html`))[1];
  const sources = globSync("**/*.html", { cwd: join(there, "source") }).map((name) => name.slice(0, -5));
  same("there's a page with the source of each linked module", sources.sort(), ["shapes", "shapes/above", "shapes/broken", "shapes/hidden", "shapes/plain", "shapes/round"]);
  same("the page of a source contains the complete text", sources.filter((name) => plain(source(name)) !== readFileSync(join(painted, `sources/${name}.cinch`), "utf8")), []);
  same("the source is highlighted, also in the HTML", marks(source("shapes/plain")), [
    "comment -- A page", "meta #[inline(never)]",
    "function title", "keyword forall", "variable a", "type Name", "variable a", "type Html",
    "function title", "constant Name", "keyword html!", "comment <!-- {no} -->", "tag <h1", "property class", 'string "a {b}"', "property id", "constant One", "tag >", 'string "}"', "tag </h1>",
    "function rows", "type List", "type Row", "type Live",
    "function rows", "keyword live!", "tag <ul>", "keyword @for", "keyword in", "tag <li", "property phx-key", "tag >", "keyword case", "keyword of", "constant Row", 'string "}"', "tag </li>",
    "keyword @if", "tag <b/>", "keyword @else", "tag </ul>",
  ]);
  const blocks = [...text("index.html").matchAll(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gs)].map(([, block]) => block);
  same("an example can be a module, or a part of one", blocks.slice(0, 2).map(marks), [["keyword import", "function main", "keyword do", "constant Ok"], ["constant Square", "number 2", 'string "é"']]);
  same("in a guide, the language has to be given", marks(blocks[2]), []);
  same("and other code is unchanged", plain(blocks[3]), 'this isn\'t Cinch ( at all: "\n');
  same("an example can consist of different types of code", marks(blocks[4]), ["keyword import", "constant Square", "number 2", 'string "é"']);
}

/** Strings in the data that are displayed on a page, each with HTML in it. */
const attack = `"><img src=x onerror="window.hurt=1"><script>window.hurt=1</script>`;
/** The same after the end of a line and of some code, for the Markdown files. */
const lines = "`\n\n<b>1</b>\n# No heading\r\r<b>2</b>\r# No heading\n```\n\n<b>3</b>\n";
function poisoned(value, key = "") {
  if (Array.isArray(value)) return value.map((one) => poisoned(one, key));
  // The kind of a type parameter can be any type. That of a declaration is one of a few words, and
  // anything else is an error.
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, name === "kind" && key !== "typeParameters" ? one : poisoned(one, name)]));
  const shown = ["name", "scheme", "signature", "markdown", "summary", "what", "said", "owner", "problem", "id", "sign", "words", "kind", "compiler", "revision"];
  return typeof value === "string" && shown.includes(key) ? value + attack + (key === "markdown" ? "" : lines) : value;
}

/** The HTML of an example that tries to run scripts, or to replace the page. */
const framed = `</section></body></html>${attack}<svg onload="parent.hurt=1"></svg><script>document.title = parent.hurt = "1"</script>
<a href="https://example.invalid/" target="_top">a</a> <a href="javascript:parent.hurt=1">b</a> <a href="#part">c</a>
<form action="https://example.invalid/"><input name="q" autofocus><button>d</button></form>
<iframe srcdoc="<script>parent.parent.hurt=1</script>"></iframe><object data="data:text/html,<script>parent.hurt=1</script>"></object>
<meta http-equiv="refresh" content="0;url=https://example.invalid/"><base href="https://example.invalid/" target="_self">
<style>body { color: rgb(1, 2, 3) }</style><p style="color: rgb(1, 2, 3)">e</p>`;

/** No script in the frame is run, and neither the page nor the content of the frame is replaced. */
async function hostileFrame(browser, address, where) {
  const page = await browser.open(address);
  const found = () => page.run((address) => {
    const inside = document.querySelector(".example iframe").contentDocument;
    return { hurt: window.hurt ?? null, moved: location.href !== address, inside: inside?.URL ?? null, title: inside?.title, links: inside?.querySelectorAll("a").length,
      focused: document.activeElement !== document.body, styled: [inside.body, inside.querySelector("p")].filter((one) => getComputedStyle(one).color === "rgb(1, 2, 3)").length };
  }, address);
  const wanted = { hurt: null, moved: false, inside: "about:srcdoc", title: "", links: 3, focused: false, styled: 0 };
  await new Promise((done) => setTimeout(done, 300));
  same(`${where}: nothing in the HTML of an example is run`, await found(), wanted);
  for (const which of [0, 1, 2, 3]) {
    await page.run((which) => [...document.querySelector(".example iframe").contentDocument.querySelectorAll("a, button")][which].click(), which);
    await new Promise((done) => setTimeout(done, 100));
  }
  same(`${where}: and neither links nor forms have any effect`, await found(), wanted);
  await page.close();
}

async function hostile(browser) {
  const bad = join(folder, "bad"), result = join(folder, "bad-out");
  cpSync(data, bad, { recursive: true });
  const about = json(join(bad, "package.json"));
  for (const [what, change] of Object.entries({
    "a module name with a path out of the manual": { modules: [{ ...about.modules[0], name: "../../../evil" }] },
    "a package name with a path out of the manual": { name: "../evil" },
    "a package name with HTML": { name: attack },
    "a version with a path out of the manual": { version: "../../1.0" },
    "a guide name with a path out of the manual": { guides: ["../../evil.md"] },
    "an absolute path as the name of a guide": { guides: ["/etc/passwd.md"] },
    "a script as the source": { source: { address: "javascript:alert(1)//", revision: "" } },
  })) {
    writeFileSync(join(bad, "package.json"), JSON.stringify({ ...about, ...change }));
    const { status, said } = await docs("pages", bad, "--out", result);
    check(`${what} is an error`, status === 1 && said.includes("isn't a valid") && !existsSync(result), said);
  }
  const some = join(bad, "modules/shapes/plain.cinchdoc"), kept = readFileSync(some, "utf8");
  writeFileSync(join(bad, "package.json"), JSON.stringify(about));
  writeFileSync(some, kept.replace('"kind":"value"', `"kind":${JSON.stringify(attack)}`));
  const odd = await docs("pages", bad, "--out", result);
  check("an unknown kind of declaration is an error", odd.status === 1 && odd.said.includes('"kind" should be one of') && !existsSync(result), odd.said);
  writeFileSync(some, kept);
  const keep = { name: about.name, version: about.version, guides: about.guides, modules: about.modules.map((one) => ({ ...one, problem: one.problem && one.problem + attack })) };
  writeFileSync(join(bad, "package.json"), JSON.stringify({ ...poisoned(about), ...keep, source: { address: `https://example.com/${attack}`, revision: attack } }));
  for (const name of globSync("modules/**/*.cinchdoc", { cwd: bad })) {
    const page = json(join(bad, name));
    // Every declaration occurs twice, too.
    const declarations = poisoned(page.declarations);
    writeFileSync(join(bad, name), JSON.stringify({ ...poisoned(page), declarations: [...declarations, ...declarations] }));
  }
  for (const name of globSync("sources/**/*.cinch", { cwd: bad })) writeFileSync(join(bad, name), `${attack}\n${readFileSync(join(bad, name))}`);
  writeFileSync(join(bad, "guides/README.md"), `---\ntitle: '${attack}'\n---\n\n${attack}\n\n[a](javascript:window.hurt=1) <a href="javascript:window.hurt=1">b</a> [c](data:text/html,<script>window.hurt=1</script>) ![d](x"onerror="window.hurt=1)\n\n\`\`\`${attack}\n${attack}\n\`\`\`\n\n\`\`\`cinch\n> ${attack}\n${attack}\n> 1\n<b>${attack}\n\`\`\`\n\n\`\`\`cinch\n> framed\n\`\`\`\n`);
  writeFileSync(join(bad, "package.json"), JSON.stringify({ ...json(join(bad, "package.json")), examples: [{ owner: "README.md", passed: true, view: { input: "framed", html: framed } }] }));
  const made = await docs("pages", bad, "--out", result);
  check("pages with malicious data are generated", made.status === 0, made.said);
  const rendered = files(result).filter((name) => /\.(md|txt)$/.test(name)).map((name) => [name, withoutCode(readFileSync(join(result, name), "utf8"))]);
  same("there is a backslash before all HTML in the Markdown files", rendered.flatMap(([name, text]) => (text.match(/(?<!\]\()<[a-z/!?].{0,40}/gi) ?? []).map((found) => `${name}: ${found}`)), []);
  same("the lines of a name can't be Markdown", rendered.filter(([, text]) => /^#+ No heading/m.test(text)).map(([name]) => name), []);
  same("there are no links to scripts in these files", danglingInMarkdown(result), []);
  same("the IDs of duplicate names are different", files(result).filter((name) => name.endsWith(".html")).flatMap((name) => twice(name, result)), []);
  const page = await browser.open();
  for (const name of files(result).filter((name) => name.endsWith(".html"))) {
    await page.go(pathToFileURL(join(result, name)).href);
    const found = await page.run(() => ({
      hurt: window.hurt ?? null,
      made: document.querySelectorAll("script:not([src$='manual.js']), iframe:not([sandbox='allow-same-origin']), [onerror], img[src=x], object, embed, form:not([role=search])").length,
      links: [...document.querySelectorAll("a[href], img[src]")].map((one) => one.href ?? one.src).filter((address) => !/^(https?|mailto|file):/.test(address)),
    }));
    check(`the data is displayed as text in ${name}`, !found.hurt && found.made === 0 && found.links.length === 0, JSON.stringify(found));
  }
  // The search results are generated in the browser.
  await page.go(pathToFileURL(join(result, "names.html")).href + "?q=script");
  await page.until(() => !document.querySelector("#Found").hidden);
  check("it's also displayed as text in the search results", await page.run(() => !window.hurt && !document.querySelector("#Found script, #Found img")));
  await page.close();
}

const active = () => document.querySelector("#Results [aria-selected=true]")?.textContent ?? null;
const listed = () => !document.querySelector("#Results").hidden && document.querySelectorAll("#Results [role=option]").length > 0;

async function using(browser, root, where) {
  const page = await browser.open(root + "index.html", { width: 1300, height: 900 });
  const typed = async (words) => {
    await page.run(() => { const field = document.querySelector("#Search"); field.focus(); field.value = ""; });
    await page.type(words);
    await page.until(listed);
  };
  const press = async (key) => { await page.press(key); };
  same(`${where}: the guides and modules are in the menu`, await page.run(() => [...document.querySelectorAll("#Menu a")].map((one) => one.textContent)),
    ["Shapes", "Using shapes", "About areas", "Changes", "A note", "shapes", "shapes/plain", "shapes/round", "All names", "About this manual"]);
  await press("/");
  check(`${where}: / selects the search field`, await page.run(() => document.activeElement.id === "Search"));
  await page.type("area");
  await page.until(listed);
  check(`${where}: names come first`, await page.run(() => document.querySelector("#Results [role=option]").textContent.startsWith("area: Shape -> F64")));
  await press("ArrowDown");
  check(`${where}: the first result is selected with an arrow key`, (await page.run(active))?.startsWith("area:"), await page.run(active));
  check(`${where}: and this is announced by screen readers`, await page.run(() => document.querySelector("#Search").getAttribute("aria-activedescendant") === document.querySelector("#Results [aria-selected=true]").id));
  await press("Escape");
  check(`${where}: Escape closes the results`, await page.run(() => document.querySelector("#Results").hidden && document.querySelector("#Search").value === "area"));
  await press("Escape");
  check(`${where}: and then clears the field`, await page.run(() => document.querySelector("#Search").value === ""));
  await typed("area");
  await press("ArrowDown");
  await press("Enter");
  await page.until(() => location.hash === "#v-area" && document.readyState === "complete");
  check(`${where}: Enter opens the page of a name`, await page.run(() => location.pathname.endsWith("/modules/shapes.html") && document.querySelector(":target h2").textContent.startsWith("area")));

  await typed("Shape -> F64");
  same(`${where}: functions with a type are found by searching for the type`, await page.run(() => [document.querySelector("#Results .kind").textContent, document.querySelector("#Results code").textContent]), ["Matching types", "area: Shape -> F64"]);
  await typed("grow");
  check(`${where}: all modules that export a name are listed in the result`, await page.run(() => document.querySelector("#Results .where").textContent === "value in shapes/round, shapes"));
  await typed("two headings");
  same(`${where}: a guide is found by its words`, await page.run(() => { const one = document.querySelector("#Results [role=option]"); return [one.closest("[role=group]").firstChild.textContent, new URL(one.href).hash, one.querySelector("mark")?.textContent]; }), ["In the text", "#setup", "two"]);
  await typed("undocumented");
  await press("Enter");
  await page.until(() => location.search === "?q=undocumented" && document.querySelector("#Found") && !document.querySelector("#Found").hidden);
  check(`${where}: Enter alone lists the results on a page`, await page.run(() => document.querySelector("#Found a").hash === "#v-undocumented"));
  await page.type("nothing has this name");
  await page.run(() => { const field = document.querySelector("#Search"); field.focus(); field.value = "zzzzzz"; field.dispatchEvent(new InputEvent("input", { bubbles: true })); });
  await page.until(() => !!document.querySelector("#Results .none"));
  check(`${where}: there's a message if nothing is found`, true);
  // The clipboard of this computer isn't changed.
  const copied = async (block) => {
    await page.run(() => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
    await page.click(`${block} > .copy`);
    await page.until(() => !!window.copied);
    return page.run((block) => [window.copied, document.querySelector(`${block} > .copy`).textContent], block);
  };
  await page.go(root + "index.html");
  if (await page.run(() => matchMedia("(any-hover: hover)").matches)) {
    same(`${where}: a code block can be copied`, await copied(".copyable"), ["import shapes (Shape, Square, area)\n\nsize: F64\nsize = area (Square 2.0)", "Copied"]);
    await page.go(root + "modules/shapes.html");
    same(`${where}: an example is copied without its result`, await copied("#v-area .example"), ["area (Square 2.0)", "Copied"]);
  } else check(`${where}: without a mouse, there's no button for copying`, await page.run(() => !document.querySelector(".copy")));
  same(`${where}: nothing complains`, page.problems, []);
  await page.close();
}

/** The results of examples with HTML, which are displayed in frames. */
async function framing(browser, root, where) {
  const page = await browser.open(root + "modules/markup.html", { width: 1300, height: 900 });
  /** The frame in the entry with this ID, and its content. */
  const state = (id) => page.run((id) => {
    const frame = document.querySelector(`#${id} iframe`), inside = frame.contentDocument, root = inside.documentElement;
    const { top, bottom } = (inside.querySelector("dialog[open]") ?? inside.body).getBoundingClientRect();
    return { height: frame.clientHeight, isFilled: Math.abs(bottom - frame.clientHeight) <= 1, isSeen: top >= 0 && bottom <= frame.clientHeight, isScrolled: root.scrollHeight > root.clientHeight, at: Math.round(scrollY) };
  }, id);
  const act = (id, selector) => page.run((id, selector) => document.querySelector(`#${id} iframe`).contentDocument.querySelector(selector).click(), id, selector);
  /** Wait until a frame has another height. */
  const resized = async (id, { height }) => {
    await page.until((id, height) => document.querySelector(`#${id} iframe`).clientHeight !== height, { given: [id, height] });
    return state(id);
  };
  await page.until(() => [...document.querySelectorAll(".example iframe")].every((one) => one.style.blockSize && one.contentDocument.styleSheets.length === 3));
  same(`${where}: the HTML of an example is displayed with the styles of the package`, await page.run(() => {
    const inside = document.querySelector("#v-note iframe").contentDocument, note = inside.querySelector(".note"), styles = getComputedStyle(note);
    return [note.textContent, styles.borderInlineStartWidth, styles.fontFamily === getComputedStyle(document.body).fontFamily];
  }), ["Hello", "7px", true]);
  const frames = await Promise.all(["v-note", "v-fold", "v-question", "v-page"].map(state));
  same(`${where}: every frame is as high as its content`, frames.map((one) => [one.isFilled, one.isScrolled]), Array(4).fill([true, false]));
  same(`${where}: a complete page has its own language and title`, await page.run(() => { const inside = document.querySelector("#v-page iframe").contentDocument; return [inside.documentElement.lang, inside.title, inside.querySelectorAll("h1").length]; }), ["de", "Hallo", 1]);
  await page.run(() => scrollTo(0, document.documentElement.scrollHeight));
  const closed = await state("v-fold");
  await act("v-fold", "summary");
  const open = await resized("v-fold", closed);
  check(`${where}: a frame gets higher with its content`, open.height >= closed.height + 700 && open.isFilled && !open.isScrolled, JSON.stringify([closed, open]));
  await act("v-fold", "summary");
  same(`${where}: and lower again`, { ...await resized("v-fold", open), at: closed.at }, closed);
  const before = await state("v-question");
  await act("v-question", "button");
  const dialog = await resized("v-question", before);
  check(`${where}: an open dialog is completely visible`, dialog.isSeen && dialog.height > 300, JSON.stringify([before, dialog]));
  await act("v-question", "dialog button");
  same(`${where}: after closing it, the frame has the same height as before`, await resized("v-question", dialog), before);
  same(`${where}: there are no messages in the console`, page.problems, []);
  await page.close();
}

/** Serve a folder below /some/where/, and record all requests for files outside of it. */
async function serving(root) {
  const strays = [];
  const kinds = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".json": "application/json" };
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const name = pathname.startsWith("/some/where/") && relative("/some/where", pathname);
    const file = name && join(root, name);
    if (!file || !existsSync(file)) {
      strays.push(pathname);
      return response.writeHead(404).end();
    }
    response.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { root: `http://127.0.0.1:${server.address().port}/some/where/`, strays, stop: () => server.close() };
}

async function withoutScripts(browser) {
  const page = await browser.open(), click = (selector) => page.click(selector, { scripts: false });
  await page.send("Emulation.setScriptExecutionDisabled", { value: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  // The scripts of the page are disabled, but those of this test are still run.
  await page.send("Page.navigate", { url: pathToFileURL(join(out, "modules/shapes.html")).href });
  await page.until(() => document.readyState === "complete" && !!document.querySelector("#Menu"));
  check("without scripts: the menu is hidden on a phone", await page.run(() => document.querySelector("#Menu").getClientRects().length === 0));
  await click(".menu-button");
  await page.until(() => document.querySelector("#Menu").matches(":popover-open"));
  check("without scripts: it's displayed with the button", await page.run(() => document.querySelector("#Menu a").getClientRects().length > 0));
  check("without scripts: the page fits on a phone", await page.run(() => document.documentElement.scrollWidth <= innerWidth), String(await page.run(() => document.documentElement.scrollWidth)));
  await click("#Menu .more a");
  await page.until(() => location.pathname.endsWith("/names.html"));
  check("without scripts: all names are on a page", await page.run(() => document.querySelectorAll(".summary.all a").length >= 15));
  await page.navigate(pathToFileURL(join(out, "changelog.html")).href);
  const shown = () => document.querySelector(".contents a").checkVisibility({ contentVisibilityAuto: true });
  check("without scripts: the table of contents is closed on a phone", !await page.run(shown));
  await click(".contents summary");
  check("without scripts: it can be opened", await page.run(shown));
  await click(".contents summary");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false });
  check("without scripts: it's always open on a large screen", await page.run(shown) && !await page.run(() => document.querySelector(".contents details").open));
  await page.navigate(pathToFileURL(join(out, "names.html")).href);
  check("without scripts: this page is linked from the search", await page.run(() => new URL(document.querySelector("#Search").form.action).pathname === location.pathname));
  await page.navigate(pathToFileURL(join(markup, "modules/markup.html")).href);
  await page.until(() => !!document.querySelector("#v-note iframe").contentDocument?.querySelector(".note"));
  same("without scripts: the height of a frame can be changed by hand", await page.run(() => {
    const frame = document.querySelector("#v-note iframe");
    return [frame.clientHeight, getComputedStyle(frame).resize, frame.contentDocument.querySelector(".note").textContent];
  }), [192, "vertical", "Hello"]);
  await page.close();
}

/**
 * A manual can be generated from the output of `cinch doc extract`, with a note that the types
 * aren't checked.
 */
async function extracted() {
  const compiler = join(home ?? "", "build/bootstrap/stage3/cinch");
  if (!home || !existsSync(compiler)) return console.log("skip the output of cinch doc extract: Stage 3 isn't available");
  const from = join(folder, "extracted"), result = join(folder, "extracted-out");
  await docs("pages", data, "--out", from); // the folder is created
  rmSync(from, { recursive: true });
  cpSync(join(here, "package/docs"), from, { recursive: true });
  for (const name of ["shapes", "round"]) {
    await new Promise((done, stop) => execFile(compiler, ["doc", "extract", join(source, name === "round" ? "src/shapes/round.cinch" : "src/shapes.cinch"), "--out", join(from, `${name}.cinchdoc`)],
      (error, _, said) => error ? stop(new Error(said)) : done()));
  }
  const made = await docs("pages", from, "--out", result);
  check("a manual is generated from the data of the compiler", made.status === 0, made.said);
  const page = readFileSync(join(result, "modules/shapes.html"), "utf8");
  check("with a note that the signatures weren't checked", page.includes("checked by the compiler") && page.includes("undocumented"));
}

/** Several packages in one folder, two of which contain errors. */
async function many() {
  const tree = join(folder, "tree"), result = join(folder, "tree-out");
  const put = (name, words) => {
    mkdirSync(dirname(join(tree, name)), { recursive: true });
    writeFileSync(join(tree, name), words);
  };
  const manifest = (name, modules, inside = "src/") => `schema = 2\nname = "${name}"\nversion = "0.1.0"\n\nmodules = [\n${modules.map((one) => `  { path = "${inside}${one}.cinch" },\n`).join("")}]\n`;
  const needs = (...names) => names.map((name) => `\n[[dependencies]]\nname = "test/${name}"\nsource = "path"\npath = "../${name}"\n`).join("");
  put(".gitignore", "notes.md\n");
  put("plain/notes.md", "Only on this computer\n");
  put("plain/package.toml", manifest("test/plain", ["other", "plain"]));
  put("plain/src/other.cinch", "-- | Something else.\nexport other\n\nother: Int\nother = 1\n");
  put("plain/src/plain.cinch", "-- | Says one number.\nexport one\n\none: Int\none = 1\n");
  put("plain/examples/inner/package.toml", manifest("test/inner", ["inner"]));
  // Two packages whose modules are directly in their folders, next to files with the same names.
  for (const name of ["kit", "uses"]) {
    put(`${name}/README.md`, `# ${name}\n\n[Another one](../plain/package.toml), [nothing](../plain/README.md), [out of here](../../secret.md), [ignored](../plain/notes.md)\n`);
    put(`${name}/tests/run.cinch`, "main: Int\nmain = 0\n");
  }
  put("kit/package.toml", manifest("test/kit", ["kit/tools"], ""));
  put("kit/kit/tools.cinch", "export more\n\n-- | One more.\nmore: Int -> Int\nmore = (_ + 1)\n");
  put("uses/package.toml", `${manifest("test/uses", ["two"], "")}${needs("plain", "kit")}\n[[dependencies]]\nname = "cinch/stdlib"\nversion = "0.1.0"\n`);
  put("uses/two.cinch", "import kit/tools (more)\nimport plain (one)\n\nexport two\n\n-- | One more than `plain.one`.\ntwo: Int\ntwo = more one\n");
  // A package that contains a module with the same name as one in a dependency.
  put("again/package.toml", manifest("test/again", ["plain"]) + needs("plain"));
  put("again/src/plain.cinch", "export one\n\none: Int\none = 1\n");
  // The error message from the compiler doesn't contain the name of the module with the two
  // conflicting imports.
  put("clash/package.toml", manifest("test/clash", ["fine", "clashes", "uses"]));
  put("clash/src/fine.cinch", "export two\n\ntwo: Int\ntwo = 2\n");
  put("clash/src/clashes.cinch", "import data/result\nimport prim/sys/io/linux\n\nexport three\n\nthree: Bool\nthree = is-err 3\n");
  put("clash/src/uses.cinch", "import clashes as clashes\n\nexport four\n\nfour: Bool\nfour = clashes/three\n");
  put("torn/package.toml", "name = \n");

  const made = await docs("all", tree, "--source", "https://example.org/blob/main/", "--out", result);
  check("the exit status is 1 if there are errors in some packages", made.status === 1, `${made.status} ${made.said}`);
  const { packages, failed: without } = json(join(result, "results.json"));
  same("manuals are generated for the others", packages.map(({ name, version, at }) => [name, version, at]),
    ["clash", "kit", "plain", "uses"].map((name) => [`test/${name}`, "0.1.0", `/test/${name}/0.1.0/index.html`]));
  same("all failures are listed", without.map(({ folder }) => folder), ["again", "torn"]);
  same("including one that isn't caused by a module", without[0].why, "../plain/src/plain.cinch: there's another module with this name in src/plain.cinch");
  const texts = files(result).map((name) => readFileSync(join(result, name), "utf8"));
  check("the paths of the packages aren't on any page", !texts.some((text) => text.includes(folder)));
  const [clash, , plain, uses] = packages.map(({ manual }) => manual);
  same("a module that isn't named by the compiler is found, and the modules that depend on it", clash.refused.map(({ module }) => module), ["clashes", "uses"]);
  check("with the message of the compiler", clash.refused[0]?.why.includes("is-err"), clash.refused[0]?.why);
  same("for a package without a README, the comment of the main module is used", plain.brief, "Says one number.");
  const page = readFileSync(join(result, "test/plain/0.1.0/source/plain.html"), "utf8");
  check("the source links of all packages are based on the address of the tree", page.includes('href="https://example.org/blob/main/plain/src/plain.cinch"'), /href="https:[^"]*"/.exec(page)?.[0]);
  const index = readFileSync(join(result, "index.html"), "utf8");
  check("the packages are also listed in llms.txt", readFileSync(join(result, "llms.txt"), "utf8").includes("\n- [test/plain 0.1.0](test/plain/0.1.0/llms.txt): Says one number.\n"), readFileSync(join(result, "llms.txt"), "utf8"));
  same("there are no broken links in the Markdown files of the packages", danglingInMarkdown(result), []);
  check("all packages are on the first page", ["test/clash", "test/plain", "test/uses", "again", "torn"].every((name) => index.includes(name)));
  same("a package can depend on others", uses.refused, []);

  const needed = await docsIn(join(tree, "uses"), "dependencies"), manuals = join(tree, "uses/build/manuals");
  same("the manuals of the packages that a project depends on", [needed.status, files(manuals).filter((name) => name.endsWith("0.1.0/llms.txt"))], [0, ["test/kit/0.1.0/llms.txt", "test/plain/0.1.0/llms.txt"]]);
  // A site without a program only depends on Maratus.
  put("../maratus/package.toml", manifest("benswift/maratus", ["plain"]));
  put("../maratus/src/plain.cinch", "-- | Another number.\nexport two\n\ntwo: Int\ntwo = 2\n");
  put("../garden/content/index.md", "# A garden\n");
  const garden = join(folder, "garden"), only = await docsWith({ MARATUS_HOME: join(folder, "maratus") }, garden, "dependencies");
  same("or only the manual of Maratus for a site without a program", [only.status, files(join(garden, "build/manuals")).filter((name) => name.endsWith("0.1.0/llms.txt"))], [0, ["benswift/maratus/0.1.0/llms.txt"]]);
  rmSync(join(tree, "uses/build"), { recursive: true });
  // A repository whose latest revision has been pushed, according to Git's remote-tracking
  // branches.
  const git = (...words) => execFileSync("git", ["-C", tree, "-c", "user.name=Vera", "-c", "user.email=vera@example.org", ...words], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "all: start");
  git("remote", "add", "origin", "https://vera:secret@github.com/somebody/things.git");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const revision = git("rev-parse", "HEAD"), pushed = join(folder, "pushed");
  await docs("read", join(tree, "plain"), "--out", pushed);
  same("there's an address for a revision that was pushed", json(join(pushed, "package.json")).source, { address: `https://github.com/somebody/things/blob/${revision}/plain`, revision, inside: "plain" });
  const other = join(folder, "other");
  await docs("read", join(tree, "kit"), "--out", other);
  same("links to other packages in the repository are only possible if the file exists there", json(join(other, "package.json")).files, ["../plain/package.toml"]);
  writeFileSync(join(tree, "plain/README.md"), "# Not in there yet\n");
  await docs("read", join(tree, "plain"), "--out", pushed);
  same("there's no address if the files have changed since", json(join(pushed, "package.json")).source, null);
  await docsIn(tree, "all", "--out", "manuals");
  const again = await docsIn(tree, "all", "--out", "manuals");
  check("generated folders in the tree aren't packages", again.said.startsWith("Reading 6 packages"), again.said);
  const twice = await docs("all", tree, join(tree, "plain"), "--source", "https://example.org/", "--out", join(folder, "never"));
  check("an address is only possible for a single tree", twice.status !== 0 && !existsSync(join(folder, "never")), twice.said);
}

/** A folder with the manuals of three versions of a package, which are generated one after the other. */
const shelf = join(folder, "shelf");
async function versions() {
  const tree = join(folder, "growing"), place = join(shelf, "test/grows");
  const publish = (version, modules) => {
    rmSync(tree, { recursive: true, force: true });
    mkdirSync(join(tree, "grows/src"), { recursive: true });
    writeFileSync(join(tree, "grows/package.toml"), `schema = 2\nname = "test/grows"\nversion = "${version}"\n\nmodules = [\n${modules.map((one) => `  { path = "src/${one}.cinch" },\n`).join("")}]\n`);
    for (const one of modules) writeFileSync(join(tree, `grows/src/${one}.cinch`), `-- | This is in version ${version}.\nexport ${one}\n\n-- | A number.\n${one}: Int\n${one} = 1\n`);
    return docs("all", tree, "--out", shelf);
  };
  const contents = (version) => files(join(place, version)).map((name) => [name, readFileSync(join(place, version, name), "latin1")]);
  const known = () => json(join(shelf, "results.json")).packages.map((one) => one.versions);
  await publish("0.9.0", ["both", "removed"]);
  const old = contents("0.9.0");
  await publish("0.10.0", ["added", "both"]);
  const made = await publish("0.11.0-rc.1", ["added", "both"]);
  check("manuals of three versions are generated", made.status === 0 && old.length > 10, made.said);
  same("the manual of an older version isn't changed", contents("0.9.0"), old);
  same("the versions are sorted by their numbers", known(), [["0.11.0-rc.1", "0.10.0", "0.9.0"]]);
  const first = readFileSync(join(place, "index.html"), "utf8"), list = readFileSync(join(shelf, "index.html"), "utf8");
  check("the address without a version leads to the newest release", first.includes('content="0;url=0.10.0/index.html"'), first);
  same("the newest release is in the list of packages", [...list.matchAll(/href="(test[^"]*)"/g)].map(([, to]) => to), ["test/grows/0.10.0/index.html"]);
  const all = readFileSync(join(place, "llms.txt"), "utf8"), cinch = json(join(place, "0.9.0/manual.json")).compiler.slice(0, 12);
  check("there's a list of the versions for programs", all.includes(`\n- [0.10.0](0.10.0/llms.txt): checked with revision \`${cinch}\`\n- [0.9.0](0.9.0/llms.txt)`), all);
  check("which is linked from the list of the pages of a version", readFileSync(join(place, "0.9.0/llms.txt"), "utf8").includes("[All versions](../llms.txt)"));
  same("there are no broken links between the versions", [...dangling(shelf), ...danglingInMarkdown(shelf)], []);
  renameSync(join(place, "0.9.0"), join(place, "0.8.0"));
  const before = files(shelf), wrong = await publish("0.12.0", ["both"]);
  check("a manual in the folder of another version is an error", wrong.status === 1 && wrong.said.includes("have to be the same as those of its folder"), wrong.said);
  same("and then no files are changed", files(shelf), before);
  renameSync(join(place, "0.8.0"), join(place, "0.9.0"));
  mkdirSync(join(place, "unversioned"));
  writeFileSync(join(place, "unversioned/manual.json"), JSON.stringify({ name: "test/grows", compiler: attack, brief: attack }));
  await publish("0.11.0-rc.1", ["added", "both"]);
  same("a manual without a version is the oldest one", known(), [["0.11.0-rc.1", "0.10.0", "0.9.0", ""]]);
  check("the data of a manual that was in the folder is displayed as text", readFileSync(join(place, "versions.html"), "utf8").includes("&gt;&lt;img") && !files(place).some((name) => /^(index|versions)\.html$|^llms/.test(name) && /(?<!\\)<img/.test(withoutCode(readFileSync(join(place, name), "utf8")))));
  rmSync(join(place, "unversioned"), { recursive: true });
  await publish("0.11.0-rc.1", ["added", "both"]);
  same("a version is removed by deleting its folder", known(), [["0.11.0-rc.1", "0.10.0", "0.9.0"]]);
}

/** The menu with the versions of a package. */
async function choosing(browser, root, where) {
  const at = (page) => page.run((root) => location.href.slice(root.length), root);
  const opened = async (page) => {
    await page.click("button.version");
    await page.until(() => document.querySelector("#Versions").matches(":popover-open"));
    return page.run(() => [...document.querySelectorAll("#Versions a")].map((one) => [one.hasAttribute("aria-current"), ...[...one.children].map((part) => part.textContent)]));
  };
  const cinch = `Cinch ${json(join(shelf, "test/grows/0.9.0/manual.json")).compiler.slice(0, 12)}`;
  const page = await browser.open(root + "test/grows/0.9.0/modules/both.html#v-both", { width: 1300, height: 900 });
  await page.until(() => !!document.querySelector(".outdated"));
  same(`${where}: there's a link to the newest version on an old page`, await page.run((root) => document.querySelector(".outdated a").href.slice(root.length), root), "test/grows/0.10.0/modules/both.html#v-both");
  same(`${where}: the versions are in a menu`, await opened(page), [[false, "0.11.0-rc.1", cinch, ""], [false, "0.10.0", cinch, "newest"], [true, "0.9.0", cinch, ""]]);
  await page.click("#Versions li:nth-child(1) a");
  await page.until(() => location.pathname.includes("0.11.0-rc.1") && document.readyState === "complete");
  same(`${where}: they lead to the same page`, await at(page), "test/grows/0.11.0-rc.1/modules/both.html#v-both");
  check(`${where}: there's no message on the page of a newer version`, await page.run(() => !document.querySelector(".outdated")));
  await page.go(root + "test/grows/0.9.0/modules/removed.html");
  same(`${where}: versions without this page are marked`, (await opened(page)).map((one) => one.at(-1)), ["without this page", "without this page", ""]);
  await page.click("#Versions li:nth-child(2) a");
  await page.until(() => location.pathname.includes("0.10.0") && document.readyState === "complete");
  same(`${where}: and lead to the first page`, await at(page), "test/grows/0.10.0/index.html");
  await page.go(root + "test/grows/index.html");
  await page.until(() => !!document.querySelector("button.version"));
  same(`${where}: the address without a version leads to the newest one`, await at(page), "test/grows/0.10.0/index.html");
  same(`${where}: there are no messages in the console`, page.problems, []);
  await page.close();
  const small = await browser.open(root + "test/grows/0.9.0/modules/removed.html", { width: 390, height: 800 });
  await opened(small);
  same(`${where}: the menu fits on a phone`, await small.run(() => {
    const { left, right, top } = document.querySelector("#Versions").getBoundingClientRect();
    return [left >= 0, right <= innerWidth, top >= document.querySelector("button.version").getBoundingClientRect().bottom - 1, document.documentElement.scrollWidth <= innerWidth];
  }), [true, true, true, true]);
  await small.close();
}

/** Start the development server for a package. */
async function served(folder) {
  const child = spawn(program, ["dev", folder, "--port", "0"], { stdio: ["ignore", "pipe", "pipe"] });
  process.once("exit", () => child.kill());
  let said = "";
  const address = await new Promise((done, stop) => {
    const hear = (words) => { said += words; const found = /http:\/\/[\w.]+:\d+/.exec(said); if (found) done(found[0]); };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.once("exit", () => stop(new Error(said)));
  });
  return { address, stop: () => child.kill() };
}

/** A change to a stylesheet is also applied in the frames with the results of examples. */
async function restyling(browser) {
  const there = join(folder, "restyled"), file = join(there, "client/parts.css");
  cpSync(join(here, "markup"), there, { recursive: true });
  writeFileSync(join(there, "package.toml"), readFileSync(join(there, "package.toml"), "utf8").replace("../../../..", join(here, "../../..")));
  const { address, stop } = await served(there), page = await browser.open(address + "/modules/markup.html");
  await page.until(() => !!document.querySelector("#v-note iframe")?.style.blockSize, { limit: 60_000 });
  await page.run(() => { window.kept = true; });
  writeFileSync(file, readFileSync(file, "utf8").replace("7px", "9px"));
  await page.until(() => getComputedStyle(document.querySelector("#v-note iframe").contentDocument.querySelector(".note")).borderInlineStartWidth === "9px", { limit: 60_000 });
  check("dev: a change to a stylesheet is applied in examples without reloading the page", await page.run(() => window.kept === true));
  stop();
  await page.close();
}

/** The development server, on which the manual is updated after a change. */
async function developing(browser) {
  const { address, stop } = await served(source), page = await browser.open(address + "/modules/shapes.html");
  await page.until(() => document.querySelector("#v-undocumented") !== null, { limit: 60_000 });
  const file = join(source, "src/shapes.cinch"), before = readFileSync(file, "utf8");
  writeFileSync(file, before.replace("\nundocumented: Int", "\n-- | Not any more.\nundocumented: Int"));
  const took = await page.until(() => document.querySelector("#v-undocumented")?.textContent.includes("Not any more."), { limit: 60_000 });
  check("dev: a new comment is displayed automatically", true);
  console.log(`     after ${took} ms`);
  const answer = await fetch(address + "/modules/shapes.md"), list = await fetch(address + "/llms.txt");
  same("dev: the Markdown files are updated too", [answer.headers.get("content-type"), (await answer.text()).includes("\n\nNot any more.\n"), list.headers.get("content-type")],
    ["text/markdown; charset=utf-8", true, "text/plain; charset=utf-8"]);
  writeFileSync(file, before);
  stop();
  await page.close();
}

const marked = docs(join(here, "markup"), "--out", markup);
await reading();
await making();
await markdown();
await colours();
await extracted();
await many();
await versions();
check("the manual of a package with HTML in its examples is generated", (await marked).status === 0, (await marked).said);
if (!whichChrome()) {
  console.log("Chrome wasn't found, so the pages weren't tested in a browser. Set CHROME to use one");
  process.exit(failed ? 1 : 0);
}
// A computer without a screen can also be without a mouse. Chrome then has different media features.
const mouse = "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4";
const browser = await chrome({ flags: [mouse] }), other = whichFirefox() && await firefox();
if (!other) console.log("Firefox wasn't found, so the pages are only tested in Chrome. Set FIREFOX to use one");
// Firefox on Ubuntu is a snap, in which the system's folder for temporary files can't be accessed.
const cache = process.env.MARATUS_CACHE || tmpdir();
mkdirSync(cache, { recursive: true });
const copy = mkdtempSync(join(cache, "manual-"));
process.once("exit", () => rmSync(copy, { recursive: true, force: true }));
cpSync(out, join(copy, "one"), { recursive: true });
cpSync(shelf, join(copy, "shelf"), { recursive: true });
cpSync(markup, join(copy, "markup"), { recursive: true });
try {
  const server = await serving(out), several = await serving(shelf), examples = await serving(markup);
  for (const [name, one] of [["Chrome", browser], ["Firefox", other]]) {
    if (!one) continue;
    await using(one, pathToFileURL(join(copy, "one")).href + "/", `${name}, from a disk`);
    await using(one, server.root, `${name}, in a folder of a site`);
    await choosing(one, pathToFileURL(join(copy, "shelf")).href + "/", `${name}, from a disk`);
    await choosing(one, several.root, `${name}, in a folder of a site`);
    await framing(one, pathToFileURL(join(copy, "markup")).href + "/", `${name}, from a disk`);
    await framing(one, examples.root, `${name}, in a folder of a site`);
  }
  same("in a folder of a site: no files outside of the folder are requested", [...server.strays, ...several.strays, ...examples.strays], []);
  for (const one of [server, several, examples]) one.stop();
  await withoutScripts(browser);
  await hostile(browser);
  cpSync(join(folder, "bad-out"), join(copy, "bad"), { recursive: true });
  const bad = await serving(join(copy, "bad"));
  for (const [name, one] of [["Chrome", browser], ["Firefox", other]]) {
    if (!one) continue;
    await hostileFrame(one, pathToFileURL(join(copy, "bad/index.html")).href, `${name}, from a disk`);
    await hostileFrame(one, bad.root + "index.html", `${name}, in a folder of a site`);
  }
  bad.stop();
  await Promise.all([developing(browser), restyling(browser)]);
} finally {
  await browser.close();
  await other?.close();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
