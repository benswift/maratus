// Run the examples of tests/examples and tests/markup, which intentionally contain errors, and test
// how they're displayed. In tests/markup, the results are HTML. How browsers display it is tested in
// pages.mjs.
//
//     node tests/examples.mjs PROGRAM
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const program = resolve(process.argv[2]);
// On macOS, the temporary folder is a symbolic link, and its real path is in the error messages.
const folder = realpathSync(mkdtempSync(join(tmpdir(), "examples-")));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));

let failed = 0;
const check = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, passed ? "" : more);
};
const same = (name, found, wanted) => check(name, JSON.stringify(found) === JSON.stringify(wanted), `is ${JSON.stringify(found, null, 1)} and should be ${JSON.stringify(wanted, null, 1)}`);

const docs = (...words) => new Promise((done) => execFile(program, words, { cwd: folder, maxBuffer: 2 ** 26 },
  (error, stdout, stderr) => done({ status: error?.code ?? 0, said: stdout, wrong: stderr })));
const text = (name) => readFileSync(join(folder, name), "utf8");

// Two more copies, with a single wrong example
for (const name of ["fruit", "small", "quiet"]) cpSync(join(import.meta.dirname, "examples"), join(folder, name), { recursive: true });
for (const name of ["small", "quiet"]) {
  rmSync(join(folder, name, "src/fruit/basket.cinch"));
  writeFileSync(join(folder, name, "package.toml"), text(`${name}/package.toml`).replace(/.*fruit\/basket.*\n/, ""));
  writeFileSync(join(folder, name, "src/fruit.cinch"), text(`${name}/src/fruit.cinch`).replace("> pip 1", "pip 1"));
  writeFileSync(join(folder, name, "README.md"), "# Fruit\n\n```cinch\n> import fruit\n> name\n>   (Cherry \"red\")\n```\n");
}
writeFileSync(join(folder, "small/pear.svg"), "<svg/>");
writeFileSync(join(folder, "small/README.md"), `${text("small/README.md")}\n[The manifest](package.toml), [its source](src/fruit.cinch#L2),\n[nothing](gone.md) and ![a pear](pear.svg)\n`);
// And one with the paths of stylesheets that can't be used
cpSync(join(import.meta.dirname, "examples"), join(folder, "styled"), { recursive: true });
writeFileSync(join(folder, "secret.css"), "");
writeFileSync(join(folder, "styled/package.toml"), `${text("styled/package.toml")}\n[maratus.docs]\nstyles = ["../secret.css", "README.md", "gone.css"]\n`);
const [made, checked, without, markup, styled] = await Promise.all([docs("fruit", "--out", "out"), docs("check", "small"), docs("check", "quiet", "--no-examples", "--json"),
  docs(join(import.meta.dirname, "markup"), "--out", "markup"), docs("check", "styled")]);
check("the manual is generated in spite of the errors", made.status === 0, made.said + made.wrong);

const { examples } = JSON.parse(text("out/manual.json"));
same("the right examples pass", examples.passed, 25);
same("the others are listed with their lines and the reasons", examples.failed.map(({ at, line, why }) => `${at}:${line} ${why}`), [
  "fruit:109 Pip can't be displayed. Its constructors are private, or it has a field that can't be displayed, such as a function. Add an instance of Show\n\n> pip 1",
  "fruit/basket:3 there's no module called fruit/nowhere\n\n> import fruit/nowhere",
  "fruit/basket:12 the result is different\n\n> count [\"pear\", \"fig\"]\n2",
  "fruit/basket:14 there's no result below this example\n\n> count []\n0",
  "fruit/basket:29 the program ended with the status 73\n\n> deep 1\ncinch: exhausted: stack",
  "fruit/basket:43 it isn't finished after 5 seconds\n\n> forever 1",
  "fruit/basket:53 this is a number, and a List String is needed here\n\n> count 1",
  "fruit/basket:62 unknown name cuont\n\n> cuont []",
  "fruit/basket:70 this is a String, and a Nat is needed here\n\n> two = \"two\"",
  "fruit/basket:79 Recipe can't be displayed. Its constructors are private, or it has a field that can't be displayed, such as a function. Add an instance of Show\n\n> Recipe { title = \"Crumble\", bake = \\time -> time }",
  "README.md:14 the result is different\n\n> box.weight\n0.25",
]);

/** The text of some HTML. */
const plain = (html) => html.replace(/<[^>]*>/g, "").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code)).replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const shown = (page) => text(page).split('<div class="example">').slice(1).map((part) => [...part.split("</section>")[0].matchAll(/<pre>(.*?)<\/pre>/gs)].map(([, code]) => plain(code).trim()));
same("the code and the results are displayed without the signs", shown("out/modules/fruit.html").slice(0, 3), [
  ["import text/scan as scan\n\nnames: List String\nnames = map name [Apple, Cherry \"sour\"]\n\nscan/join \" and \" names", '"an apple and a sour cherry"'],
  ["names", "[ \"an apple\"\n, \"a sour cherry\"\n]", "length-nat names", "2"],
  ["[Apple, Cherry \"\\\"sweet\\\"\"]", "[Apple, Cherry \"\\\"sweet\\\"\"]"],
]);
same("an example below other code is separate from it", [shown("out/modules/fruit.html").find(([code]) => code === "plant 1"), /<code[^>]*>Fork\n├ Fork\n│ └ Leaf\n└ Leaf\n<\/code><\/pre>\s*<div class="example">/.test(text("out/modules/fruit.html"))],
  [["plant 1", "Fork [Fork [Leaf] None] (Some Leaf)"], true]);
check("the Markdown version contains the examples as they are", text("out/modules/fruit.md").includes('```cinch\n> name Apple\n"an apple"\n> name (Cherry "sweet")\n"a sweet cherry"\n```'), text("out/modules/fruit.md"));
const pages = ["out/modules/fruit.html", "out/modules/fruit/basket.html", "out/index.html"].map(text);
same("there's a note beside the names with a failed example", pages.map((page) => page.match(/\d examples? fails?\./g)),
  [["1 example fails."], ["1 example fails.", "2 examples fail.", ...Array(6).fill("1 example fails.")], ["1 example fails."]]);

same("the actual result of an example is printed, so that it can be copied", checked.wrong.split("\n").slice(-7).join("\n").trimEnd(),
  "README.md:5: there's no result below this example\n\n  > name\n  >   (Cherry \"red\")\n  \"a red cherry\"");
same("links to missing files are reported, and images that aren't displayed", checked.wrong.split("\n").filter((line) => line.startsWith("README.md:1")),
  ["README.md:10: there's nothing at gone.md", "README.md:10: pear.svg isn't included, because SVG files can contain scripts"]);
same("the exit status is 1 if there are any problems", [checked.said, checked.status], ["18 examples passed, 3 problems\n", 1]);
same("with an option, no examples are run", [JSON.parse(without.said).examples, without.status], [{ passed: 0, failed: [] }, 0]);

// HTML

same("HTML doesn't need a result below the example", [markup.status, JSON.parse(text("markup/manual.json")).examples], [0, { passed: 10, failed: [
  { at: "markup", line: 17, owner: "markup.note", name: "", why: 'the result is different\n\n> note "two"\n<p class="note">two</p>' },
  { at: "markup", line: 28, owner: "markup.note", name: "", why: 'there\'s no result below this example\n\n> Some (note "c")\nSome (<p class="note">c</p>)' },
] }]);
const [parts, start] = ["markup/modules/markup.html", "markup/index.html"].map((name) => ({ name, frames: [...text(name).matchAll(/<iframe ([^>]*)><\/iframe>/g)].map(([, one]) =>
  Object.fromEntries([...one.matchAll(/([a-z]+)="([^"]*)"/g)].map(([, name, value]) => [name, plain(value.replaceAll("<", "&lt;"))]))) }));
same("it's displayed in a frame, apart from text and parts of other values", [parts, start].map(({ frames }) => frames.length), [4, 1]);
same("no scripts can run in it", [...new Set([...parts.frames, ...start.frames].map((one) => one.sandbox))], ["allow-same-origin"]);
const linked = ({ name, frames }) => [...new Set(frames.map((one) => [...one.srcdoc.matchAll(/<link rel="stylesheet" href="([^"]*)">/g)].map(([, to]) => join(name, "..", to)).join(" ")))];
const sheets = ["markup/styles/benswift/maratus/client/theme.css", "markup/styles/client/parts.css", "markup/frame.css"];
same("the stylesheets from the manifest are linked in the same order", [linked(parts), linked(start)], [[sheets.join(" ")], [sheets.join(" ")]]);
same("and they're the original files", sheets.slice(0, 2).map(text), ["../../client/theme.css", "tests/markup/client/parts.css"].map((name) => readFileSync(join(import.meta.dirname, "..", name), "utf8")));
same("a part of a page is in a section, and a complete page is unchanged", [parts.frames[0], parts.frames[3]].map((one) => one.srcdoc.split(/<link[^>]*>/).at(-1)),
  ['</head><body><section><p class="note">Hello</p></section></body></html>', '<!doctype html>\n  <html lang="de"><head><title>Hallo</title></head>\n    <body><main><h1>Hallo</h1><p class="note">Welt</p></main></body></html>']);
const source = `<details>
  <summary>More</summary>
  <div class="tall">
    <p class="note">Hello</p>
  </div>
</details>
<ul>
  <li>A <b>bold</b> word</li>
  <li title="1 > 0">and <code>code</code></li>
</ul>
<pre>one
  two &gt; 1</pre>
<hr>
<p></p>
<x-list><x-item>One</x-item><x-group hidden>
    <ul>
      <li>Two</li>
    </ul>
  </x-group>
</x-list>
A <x-word>word</x-word>`;
same("the source is below it, with indentation", plain(text(parts.name).split("<summary>HTML</summary><pre")[2].split("</pre>")[0].replace(/^[^>]*>/, "")).trim(), source);
check("and also in the Markdown version", text("markup/modules/markup.md").includes(`\n> }\n${source}\n\`\`\`\n`), text("markup/modules/markup.md"));
check("in a guide too", text("markup/index.md").includes('\n> html!{{note "first"}{note "second"}}\n<p class="note">first</p>\n<p class="note">second</p>\n```\n'), text("markup/index.md"));
same("a stylesheet has to be a CSS file of the package", [styled.status, styled.wrong.trim().replaceAll(join(folder, "styled/"), "").split("\n")],
  [1, ["../secret.css", "README.md", "gone.css"].map((name) => `package.toml: there's no stylesheet ${name}`)]);

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
