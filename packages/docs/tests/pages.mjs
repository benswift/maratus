// Test the manual of tests/package, which intentionally contains errors, links to files outside the
// package, and scripts in its texts. The package is read with the compiler, the pages are
// generated, and then tested in Chrome and Firefox.
//
//     node tests/pages.mjs PROGRAM
import { execFile, execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
const docsIn = (cwd, ...words) => new Promise((done) => execFile(program, words, { cwd, maxBuffer: 2 ** 26 },
  (error, stdout, stderr) => done({ status: error?.code ?? 0, said: stdout + stderr })));

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const files = (root) => globSync("**/*", { cwd: root }).filter((name) => statSync(join(root, name)).isFile()).sort();

// A copy, with a link to a file outside the package that must not be published.
const source = join(folder, "package"), data = join(folder, "data"), out = join(folder, "out");
cpSync(join(here, "package"), source, { recursive: true });
writeFileSync(join(folder, "secret.md"), "# A secret of this computer\n");
writeFileSync(join(folder, "secret.png"), readFileSync(join(source, "docs/square.png")));
symlinkSync("../../secret.md", join(source, "docs/linked.md"));
symlinkSync("../../secret.png", join(source, "docs/linked.png"));

async function reading() {
  // The folder for the data doesn't exist yet.
  const read = await docsIn(folder, "read", "package", "--examples", "--out", "data");
  check("the package can be read", read.status === 0, read.said);
  const about = json(join(data, "package.json"));
  same("the name and version are those of the manifest", [about.name, about.version], ["test/shapes", "1.2.0"]);
  same("the revision is that of the compiler", about.compiler, readFileSync(join(here, "../../../tools/cinch-revision"), "utf8").trim());
  const problems = Object.fromEntries(about.modules.map(({ name, problem }) => [name, problem]));
  check("a mistake in a module is told with its place", problems["shapes/broken"]?.startsWith("src/shapes/broken.cinch:5:9: this is a String, and an Int is needed here"), problems["shapes/broken"]);
  check("a module that needs it is left out too", problems["shapes/above"]?.includes("shapes/broken"), problems["shapes/above"]);
  same("the others are fine", [problems.shapes, problems["shapes/round"], problems["shapes/plain"]], [null, null, null]);
  same("examples run", about.examples.map(({ owner, name, passed }) => [owner, name, passed]), [["shapes.area", "square", true], ["shapes.corner", "wrong", false]]);
  const names = files(data);
  check("nothing from outside the package is read", !names.some((name) => /secret|linked/.test(name)), names.join(" "));
  check("no page knows where the package was", !names.some((name) => readFileSync(join(data, name), "utf8").includes(folder)));

  const shapes = json(join(data, "modules/shapes.cinchdoc"));
  const one = (name) => shapes.declarations.find((found) => found.name === name);
  same("everything that the module exports is there", shapes.declarations.filter(({ kind }) => kind !== "instance").map(({ name }) => name).sort(),
    ["Box", "Circle", "Corner", "HasArea", "Riddle", "Shape", "area", "corner", "described", "grow", "riddle", "twice", "undocumented"]);
  same("a type that's only exported by name keeps what's in it", [one("Corner").children, one("Corner").hides], [[], true]);
  same("a type with a comment for each part", one("Box").children.map(({ name, scheme, doc }) => [name, scheme, doc.markdown.slice(0, 11)]), [["width", "F64", "How wide it"], ["height", "F64", "How high it"]]);
  same("a type from elsewhere keeps its home", one("Circle").id, "shapes/round.Circle");
  check("without a comment there's none", !one("undocumented").doc);
  const round = json(join(data, "modules/shapes/round.cinchdoc")).declarations;
  same("only constructors that others can use are public", ["Shade", "Disc"].map((name) => round.find((found) => found.name === name)).map(({ children, hides }) => [children.map((part) => part.name), hides]), [[["Light"], true], [[], true]]);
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
  check("the pages are made", made.status === 0, made.said);
  const manual = json(join(out, "manual.json"));
  same("the manual says what it has", [manual.modules, manual.names, manual.documented, manual.examples], [["shapes", "shapes/round", "shapes/plain"], 17, 15, { passed: 1, failed: 1 }]);
  same("and what it lacks", manual.refused.map((one) => one.module), ["shapes/broken", "shapes/above"]);
  same("no link leads nowhere", dangling(out), []);
  const circle = /<section class="entry" id="t-Circle">.*?<\/section>/s.exec(readFileSync(join(out, "modules/shapes/round.html"), "utf8"))?.[0];
  check("a name says which other modules have it", circle?.includes('Also in <a href="../shapes.html">shapes</a>'), circle);
  const shapes = readFileSync(join(out, "modules/shapes.html"), "utf8");
  const blocks = [...shapes.split('<section class="entry"')[0].matchAll(/<pre.*?<\/pre>/gs)].map(([block]) => block);
  same("what's set off in a comment keeps its lines", blocks.map((block) => plain(block).trim()), ["import shapes (Shape, area)\nimport shapes/round as round", "sides  name\n4      square"]);
  same("it has colours if it's Cinch", blocks.map((block) => marks(block).length > 0), [true, false]);
  check("and a list its paragraphs", /<p>a corner<\/p>\s*<p>Nobody can see into it\.<\/p>\s*<ol>/.test(shapes), shapes.slice(shapes.indexOf("Shapes have"), shapes.indexOf("Shapes have") + 400));
  same("no page has an id twice", files(out).filter((name) => name.endsWith(".html")).flatMap((name) => twice(name, out)), []);
  const report = readFileSync(join(out, "report.html"), "utf8");
  for (const lost of ["docs/gone.md", "../../secret.md", "../../secret.png", "docs/drawing.svg"]) check(`the report has the link to ${lost}`, report.includes(lost));
  const names = files(out);
  check("no file from outside is there", !names.some((name) => /secret|linked/.test(name)), names.join(" "));
  same("the source of a private module is there if something links to it", ["shapes/hidden", "shapes/alone"].map((name) => names.includes(`source/${name}.html`)), [true, false]);
  const wrong = readFileSync(join(out, "source/shapes/broken.html"), "utf8");
  check("an error leads to the source, and back", report.includes('<a href="source/shapes/broken.html">') && wrong.includes('<a href="../../report.html">Has an error</a>'), wrong.slice(0, 2000));
  const again = await docs("pages", data, "--out", out);
  check("making it again takes the same folder", again.status === 0, again.said);
  // The package can be in a subfolder of its repository, and there can be links to files in the
  // rest of it.
  const placed = join(folder, "placed"), there = join(folder, "placed-out");
  cpSync(data, placed, { recursive: true });
  const leads = async (from) => {
    writeFileSync(join(placed, "package.json"), JSON.stringify({ ...json(join(data, "package.json")), source: { revision: "", ...from } }));
    const { status, said } = await docs("pages", placed, "--out", there);
    if (status) return said;
    return [...readFileSync(join(there, "index.html"), "utf8").matchAll(/<a href="(https:[^"]*)">(something|out of)/g)].map(([, to]) => to);
  };
  const web = "https://example.org/blob/main";
  same("a link to another file leads to the repository", await leads({ address: `${web}/packages/more/shapes`, inside: "packages/more/shapes" }), [`${web}/packages/more/shapes/docs/gone.md`, `${web}/packages/secret.md`]);
  same("one out of the repository leads nowhere", await leads({ address: `${web}/shapes`, inside: "shapes" }), [`${web}/shapes/docs/gone.md`]);
  same("and so does one out of the package, if nobody knows where that is", await leads({ address: `${web}/shapes`, inside: "another" }), [`${web}/shapes/docs/gone.md`]);
  const taken = await docs("pages", data, "--out", source);
  check("a folder with somebody's files stays as it is", taken.status !== 0 && existsSync(join(source, "package.toml")), taken.said);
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
  check("pages with code of all kinds are made", made.status === 0, made.said);
  const text = (name) => readFileSync(join(there, name), "utf8");
  const source = (name) => /<pre tabindex="0"><code>(.*)<\/code><\/pre>/s.exec(text(`source/${name}.html`))[1];
  const sources = globSync("**/*.html", { cwd: join(there, "source") }).map((name) => name.slice(0, -5));
  same("each module that something leads to has a page with its source", sources.sort(), ["shapes", "shapes/above", "shapes/broken", "shapes/hidden", "shapes/plain", "shapes/round"]);
  same("a page of a source has its text", sources.filter((name) => plain(source(name)) !== readFileSync(join(painted, `sources/${name}.cinch`), "utf8")), []);
  same("the parts of a source have colours, also in its HTML", marks(source("shapes/plain")), [
    "comment -- A page", "meta #[inline(never)]",
    "function title", "keyword forall", "variable a", "type Name", "variable a", "type Html",
    "function title", "constant Name", "keyword html!", "comment <!-- {no} -->", "tag <h1", "property class", 'string "a {b}"', "property id", "constant One", "tag >", 'string "}"', "tag </h1>",
    "function rows", "type List", "type Row", "type Live",
    "function rows", "keyword live!", "tag <ul>", "keyword @for", "keyword in", "tag <li", "property phx-key", "tag >", "keyword case", "keyword of", "constant Row", 'string "}"', "tag </li>",
    "keyword @if", "tag <b/>", "keyword @else", "tag </ul>",
  ]);
  const blocks = [...text("index.html").matchAll(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gs)].map(([, block]) => block);
  same("an example can be a module, or lines from one", blocks.slice(0, 2).map(marks), [["keyword import", "function main", "keyword do", "constant Ok"], ["constant Square", "number 2", 'string "é"']]);
  same("a guide has to say that something is Cinch", marks(blocks[2]), []);
  same("and what isn't keeps its text", plain(blocks[3]), 'this isn\'t Cinch ( at all: "\n');
  same("the parts of an example can be of different kinds", marks(blocks[4]), ["keyword import", "constant Square", "number 2", 'string "é"']);
}

/** Strings in the data that are displayed on a page, each with HTML in it. */
const attack = `"><img src=x onerror="window.hurt=1"><script>window.hurt=1</script>`;
function poisoned(value, key = "") {
  if (Array.isArray(value)) return value.map((one) => poisoned(one, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, poisoned(one, name)]));
  const shown = ["name", "scheme", "signature", "markdown", "summary", "what", "said", "owner", "problem", "id", "sign", "words", "kind", "compiler", "revision"];
  return typeof value === "string" && shown.includes(key) ? value + attack : value;
}

async function hostile(browser) {
  const bad = join(folder, "bad"), result = join(folder, "bad-out");
  cpSync(data, bad, { recursive: true });
  const about = json(join(bad, "package.json"));
  for (const [what, change] of Object.entries({
    "a module's name that leads out of the manual": { modules: [{ ...about.modules[0], name: "../../../evil" }] },
    "a package's name that does": { name: "../evil" },
    "a package's name with HTML": { name: attack },
    "a version that leads out of it": { version: "../../1.0" },
    "a guide's name that does": { guides: ["../../evil.md"] },
    "a guide's whole path": { guides: ["/etc/passwd.md"] },
    "a script as the source": { source: { address: "javascript:alert(1)//", revision: "" } },
  })) {
    writeFileSync(join(bad, "package.json"), JSON.stringify({ ...about, ...change }));
    const { status, said } = await docs("pages", bad, "--out", result);
    check(`${what} is a mistake`, status === 1 && said.includes("isn't a valid") && !existsSync(result), said);
  }
  const keep = { name: about.name, version: about.version, guides: about.guides, modules: about.modules.map((one) => ({ ...one, problem: one.problem && one.problem + attack })) };
  writeFileSync(join(bad, "package.json"), JSON.stringify({ ...poisoned(about), ...keep, source: { address: `https://example.com/${attack}`, revision: attack } }));
  for (const name of globSync("modules/**/*.cinchdoc", { cwd: bad })) {
    const page = json(join(bad, name));
    // Every declaration occurs twice, too.
    const declarations = poisoned(page.declarations);
    writeFileSync(join(bad, name), JSON.stringify({ ...poisoned(page), declarations: [...declarations, ...declarations] }));
  }
  for (const name of globSync("sources/**/*.cinch", { cwd: bad })) writeFileSync(join(bad, name), `${attack}\n${readFileSync(join(bad, name))}`);
  writeFileSync(join(bad, "guides/README.md"), `---\ntitle: '${attack}'\n---\n\n${attack}\n\n[a](javascript:window.hurt=1) <a href="javascript:window.hurt=1">b</a> [c](data:text/html,<script>window.hurt=1</script>) ![d](x"onerror="window.hurt=1)\n\n\`\`\`${attack}\n${attack}\n\`\`\`\n`);
  const made = await docs("pages", bad, "--out", result);
  check("pages of hostile data are made", made.status === 0, made.said);
  same("each name that's there twice has its own id", files(result).filter((name) => name.endsWith(".html")).flatMap((name) => twice(name, result)), []);
  const page = await browser.open();
  for (const name of files(result).filter((name) => name.endsWith(".html"))) {
    await page.go(pathToFileURL(join(result, name)).href);
    const found = await page.run(() => ({
      hurt: window.hurt ?? null,
      made: document.querySelectorAll("script:not([src$='manual.js']), iframe, [onerror], img[src=x], object, embed, form:not([role=search])").length,
      links: [...document.querySelectorAll("a[href], img[src]")].map((one) => one.href ?? one.src).filter((address) => !/^(https?|mailto|file):/.test(address)),
    }));
    check(`${name} shows it as text`, !found.hurt && found.made === 0 && found.links.length === 0, JSON.stringify(found));
  }
  // The search results are generated in the browser.
  await page.go(pathToFileURL(join(result, "names.html")).href + "?q=script");
  await page.until(() => !document.querySelector("#Found").hidden);
  check("and so does the search", await page.run(() => !window.hurt && !document.querySelector("#Found script, #Found img")));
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
  same(`${where}: the menu has the guides and modules`, await page.run(() => [...document.querySelectorAll("#Menu a")].map((one) => one.textContent)),
    ["Shapes", "Using shapes", "About areas", "Changes", "A note", "shapes", "shapes/plain", "shapes/round", "All names", "About this manual"]);
  await press("/");
  check(`${where}: / goes to the search`, await page.run(() => document.activeElement.id === "Search"));
  await page.type("area");
  await page.until(listed);
  check(`${where}: names come first`, await page.run(() => document.querySelector("#Results [role=option]").textContent.startsWith("area: Shape -> F64")));
  await press("ArrowDown");
  check(`${where}: an arrow chooses the first`, (await page.run(active))?.startsWith("area:"), await page.run(active));
  check(`${where}: and says so to a screen reader`, await page.run(() => document.querySelector("#Search").getAttribute("aria-activedescendant") === document.querySelector("#Results [aria-selected=true]").id));
  await press("Escape");
  check(`${where}: Escape closes the results`, await page.run(() => document.querySelector("#Results").hidden && document.querySelector("#Search").value === "area"));
  await press("Escape");
  check(`${where}: and then empties the field`, await page.run(() => document.querySelector("#Search").value === ""));
  await typed("area");
  await press("ArrowDown");
  await press("Enter");
  await page.until(() => location.hash === "#v-area" && document.readyState === "complete");
  check(`${where}: Enter opens the page of a name`, await page.run(() => location.pathname.endsWith("/modules/shapes.html") && document.querySelector(":target h2").textContent.startsWith("area")));

  await typed("Shape -> F64");
  same(`${where}: a type finds functions with it`, await page.run(() => [document.querySelector("#Results .kind").textContent, document.querySelector("#Results code").textContent]), ["Matching types", "area: Shape -> F64"]);
  await typed("grow");
  check(`${where}: a result names every module that has it`, await page.run(() => document.querySelector("#Results .where").textContent === "value in shapes/round, shapes"));
  await typed("two headings");
  same(`${where}: words find a guide`, await page.run(() => { const one = document.querySelector("#Results [role=option]"); return [one.closest("[role=group]").firstChild.textContent, new URL(one.href).hash, one.querySelector("mark")?.textContent]; }), ["In the text", "#setup", "two"]);
  await typed("undocumented");
  await press("Enter");
  await page.until(() => location.search === "?q=undocumented" && document.querySelector("#Found") && !document.querySelector("#Found").hidden);
  check(`${where}: Enter alone lists the results on a page`, await page.run(() => document.querySelector("#Found a").hash === "#v-undocumented"));
  await page.type("nothing has this name");
  await page.run(() => { const field = document.querySelector("#Search"); field.focus(); field.value = "zzzzzz"; field.dispatchEvent(new InputEvent("input", { bubbles: true })); });
  await page.until(() => !!document.querySelector("#Results .none"));
  check(`${where}: something that isn't there says so`, true);
  same(`${where}: nothing complains`, page.problems, []);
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
  const page = await browser.open();
  await page.send("Emulation.setScriptExecutionDisabled", { value: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  // The scripts of the page are disabled, but those of this test are still run.
  await page.send("Page.navigate", { url: pathToFileURL(join(out, "modules/shapes.html")).href });
  await page.until(() => document.readyState === "complete" && !!document.querySelector("#Menu"));
  check("without scripts: a phone hides the menu", await page.run(() => document.querySelector("#Menu").getClientRects().length === 0));
  await page.click(".menu-button");
  await page.until(() => document.querySelector("#Menu").matches(":popover-open"));
  check("without scripts: and its button shows it", await page.run(() => document.querySelector("#Menu a").getClientRects().length > 0));
  check("without scripts: the page fits a phone", await page.run(() => document.documentElement.scrollWidth <= innerWidth), String(await page.run(() => document.documentElement.scrollWidth)));
  await page.click("#Menu .more a");
  await page.until(() => location.pathname.endsWith("/names.html"));
  check("without scripts: all names are on a page", await page.run(() => document.querySelectorAll(".summary.all a").length >= 15));
  check("without scripts: the search leads there", await page.run(() => new URL(document.querySelector("#Search").form.action).pathname === location.pathname));
  await page.close();
}

/**
 * A manual can be generated from the output of `cinch doc extract`, with a note that the types
 * aren't checked.
 */
async function extracted() {
  const compiler = join(home ?? "", "build/bootstrap/stage3/cinch");
  if (!home || !existsSync(compiler)) return console.log("skip what cinch doc extract writes: no Stage 3 here");
  const from = join(folder, "extracted"), result = join(folder, "extracted-out");
  await docs("pages", data, "--out", from); // the folder is created
  rmSync(from, { recursive: true });
  cpSync(join(here, "package/docs"), from, { recursive: true });
  for (const name of ["shapes", "round"]) {
    await new Promise((done, stop) => execFile(compiler, ["doc", "extract", join(source, name === "round" ? "src/shapes/round.cinch" : "src/shapes.cinch"), "--out", join(from, `${name}.cinchdoc`)],
      (error, _, said) => error ? stop(new Error(said)) : done()));
  }
  const made = await docs("pages", from, "--out", result);
  check("the compiler's own extraction makes a manual", made.status === 0, made.said);
  const page = readFileSync(join(result, "modules/shapes.html"), "utf8");
  check("which says that its signatures aren't checked", page.includes("checked by the compiler") && page.includes("undocumented"));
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
  put("plain/package.toml", manifest("test/plain", ["other", "plain"]));
  put("plain/src/other.cinch", "-- | Something else.\nexport other\n\nother: Int\nother = 1\n");
  put("plain/src/plain.cinch", "-- | Says one number.\nexport one\n\none: Int\none = 1\n");
  put("plain/examples/inner/package.toml", manifest("test/inner", ["inner"]));
  // Two packages whose modules are directly in their folders, next to files with the same names.
  for (const name of ["kit", "uses"]) {
    put(`${name}/README.md`, `# ${name}\n`);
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
  check("some of many packages can't be read", made.status === 1, `${made.status} ${made.said}`);
  const { packages, failed: without } = json(join(result, "results.json"));
  same("the others have manuals", packages.map(({ name, version, at }) => [name, version, at]),
    ["clash", "kit", "plain", "uses"].map((name) => [`test/${name}`, "0.1.0", `/test/${name}/0.1.0/index.html`]));
  same("each failure is told", without.map(({ folder }) => folder), ["again", "torn"]);
  same("also one that no module is to blame for", without[0].why, "../plain/src/plain.cinch: there's another module with this name in src/plain.cinch");
  const texts = files(result).map((name) => readFileSync(join(result, name), "utf8"));
  check("no page knows where the packages were", !texts.some((text) => text.includes(folder)));
  const [clash, , plain, uses] = packages.map(({ manual }) => manual);
  same("a module is found that the compiler didn't name, and what uses it", clash.refused.map(({ module }) => module), ["clashes", "uses"]);
  check("with the compiler's reason", clash.refused[0]?.why.includes("is-err"), clash.refused[0]?.why);
  same("a package without a README has the words of its own module", plain.brief, "Says one number.");
  const page = readFileSync(join(result, "test/plain/0.1.0/source/plain.html"), "utf8");
  check("the address of a tree leads to each package's files", page.includes('href="https://example.org/blob/main/plain/src/plain.cinch"'), /href="https:[^"]*"/.exec(page)?.[0]);
  const index = readFileSync(join(result, "index.html"), "utf8");
  check("the first page has them all", ["test/clash", "test/plain", "test/uses", "again", "torn"].every((name) => index.includes(name)));
  same("a package can use others", uses.refused, []);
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
  same("a revision that has been pushed has an address", json(join(pushed, "package.json")).source, { address: `https://github.com/somebody/things/blob/${revision}/plain`, revision, inside: "plain" });
  writeFileSync(join(tree, "plain/README.md"), "# Not in there yet\n");
  await docs("read", join(tree, "plain"), "--out", pushed);
  same("one with changes hasn't", json(join(pushed, "package.json")).source, null);
  await docsIn(tree, "all", "--out", "manuals");
  const again = await docsIn(tree, "all", "--out", "manuals");
  check("what's made in the tree isn't a package of it", again.said.startsWith("Reading 6 packages"), again.said);
  const twice = await docs("all", tree, join(tree, "plain"), "--source", "https://example.org/", "--out", join(folder, "never"));
  check("one address can't be for two trees", twice.status !== 0 && !existsSync(join(folder, "never")), twice.said);
}

/** The development server, on which the manual is updated after a change. */
async function developing(browser) {
  const child = spawn(program, ["dev", source, "--port", "0"], { stdio: ["ignore", "pipe", "pipe"] });
  process.once("exit", () => child.kill());
  let said = "";
  const address = await new Promise((done, stop) => {
    const hear = (words) => { said += words; const found = /http:\/\/[\w.]+:\d+/.exec(said); if (found) done(found[0]); };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.once("exit", () => stop(new Error(said)));
  });
  const page = await browser.open(address + "/modules/shapes.html");
  await page.until(() => document.querySelector("#v-undocumented") !== null, { limit: 60_000 });
  const file = join(source, "src/shapes.cinch"), before = readFileSync(file, "utf8");
  writeFileSync(file, before.replace("\nundocumented: Int", "\n-- | Not any more.\nundocumented: Int"));
  const took = await page.until(() => document.querySelector("#v-undocumented")?.textContent.includes("Not any more."), { limit: 60_000 });
  check("dev: a new comment shows by itself", true);
  console.log(`     after ${took} ms`);
  writeFileSync(file, before);
  child.kill();
  await page.close();
}

await reading();
await making();
await colours();
await extracted();
await many();
if (!whichChrome()) {
  console.log("There's no Chrome here, so nobody has looked at the pages. Set CHROME to one");
  process.exit(failed ? 1 : 0);
}
const browser = await chrome(), other = whichFirefox() && await firefox();
if (!other) console.log("There's no Firefox here, so only Chrome looks at the pages. FIREFOX can name one");
// Firefox on Ubuntu is a snap, in which the system's folder for temporary files can't be accessed.
const copy = mkdtempSync(join(process.env.MARATUS_CACHE || tmpdir(), "manual-"));
process.once("exit", () => rmSync(copy, { recursive: true, force: true }));
cpSync(out, copy, { recursive: true });
try {
  const server = await serving(out);
  for (const [name, one] of [["Chrome", browser], ["Firefox", other]]) {
    if (!one) continue;
    await using(one, pathToFileURL(copy).href + "/", `${name}, from a disk`);
    await using(one, server.root, `${name}, in a folder of a site`);
  }
  same("in a folder of a site: nothing outside of it is needed", server.strays, []);
  server.stop();
  await withoutScripts(browser);
  await hostile(browser);
  await developing(browser);
} finally {
  await browser.close();
  await other?.close();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
