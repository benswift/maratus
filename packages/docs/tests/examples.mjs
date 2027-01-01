// Run the examples of tests/examples, which intentionally contain errors, and test how they're
// displayed.
//
//     node tests/examples.mjs PROGRAM
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const program = resolve(process.argv[2]);
const folder = mkdtempSync(join(tmpdir(), "examples-"));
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
const [made, checked, without] = await Promise.all([docs("fruit", "--out", "out"), docs("check", "small"), docs("check", "quiet", "--no-examples", "--json")]);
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

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
