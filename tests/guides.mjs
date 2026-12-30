// Does what the guides say, from top to bottom, each guide in a new folder:
//
//     node tests/guides.mjs COMMAND FOLDER [GUIDE]...
//
// COMMAND is maratus. The blocks of code in a guide are taken like this:
//
// - `sh` runs line by line. `maratus dev` and `maratus serve` keep running until the next
//   one, or until the guide ends. With `fails` after `sh`, the last line has to
// - `text` is a part of what the commands before it wrote, with … for anything
// - a block with title="FILE" is a whole file, which is written there
// - `diff` with a title is a change of that file. A line with only … leads to the next place
// - `json` is what goes over the wire, for the checks to compare
// - any other block has to be in a file of the project or of this repository, apart from the
//   white space. A line with only … leaves something out
//
// `skip` after the language leaves a block out. Links to files have to lead somewhere.
//
// Then come the checks below, which use what the guide has made. A guide can go on with the
// project of another one.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { chrome, whichChrome } from "./tools/chrome.mjs";

const [command, out, ...wanted] = process.argv.slice(2);
if (!whichChrome()) {
  console.log("There's no Chrome here. Set CHROME to one");
  process.exit(77);
}
const framework = resolve(import.meta.dirname, "..");
const env = { ...process.env, PATH: `${dirname(resolve(command))}:${process.env.PATH}` };

/** The blocks of code in a guide, with the line that each starts on. */
function blocks(source) {
  const found = [];
  let open;
  for (const [at, line] of source.split("\n").entries()) {
    const fence = /^(`{3,})(.*)$/.exec(line);
    if (open && fence && fence[1].length >= open.fence.length && !fence[2]) {
      found.push(open);
      open = undefined;
    } else if (open) open.lines.push(line);
    else if (fence) {
      const [language = ""] = fence[2].split(" ");
      open = {
        fence: fence[1],
        language,
        title: /title="(.*?)"/.exec(fence[2])?.[1],
        fails: / fails\b/.test(fence[2]),
        skip: / skip\b/.test(fence[2]),
        line: at + 1,
        lines: [],
      };
    }
  }
  if (open) throw new Error(`the block in line ${open.line} doesn't end`);
  return found;
}

/** A text after these changes, each of which has to fit whole lines in one place. */
function changed(source, lines) {
  const places = [[]];
  for (const line of lines) line === "…" ? places.push([]) : places.at(-1).push(line);
  for (const place of places) {
    const without = (mark) =>
      place.filter((line) => line[0] !== mark).map((line) => line.slice(1)).join("\n");
    const before = `\n${without("+")}\n`;
    const count = `\n${source}`.split(before).length - 1;
    if (count !== 1) throw new Error(`this is there ${count} times:${before}`);
    source = `\n${source}`.replace(before, () => `\n${without("-")}\n`).slice(1);
  }
  return source;
}

/** What's wrong with the links to files in one of them, and to their headings. */
function deadLinks(file) {
  const wrong = [];
  const without = (source) => source.replace(/^(`{3,}).*?^\1$/gms, "").replace(/`[^`]*`/g, "");
  for (const [, to] of without(readFileSync(file, "utf8")).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/.test(to)) continue;
    const [path, part] = to.split("#");
    const target = path ? join(dirname(file), path) : file;
    const names = () =>
      [...without(readFileSync(target, "utf8")).matchAll(/^#+ (.*)$/gm)].map(([, heading]) =>
        heading.toLowerCase().replace(/[^\w\s-]/g, "").replaceAll(" ", "-"),
      );
    if (!existsSync(target) || (part && !names().includes(part)))
      wrong.push(`${basename(file)}: the link to ${to} leads nowhere`);
  }
  return wrong;
}

/** Runs a line in a folder, and gives its status and what it said. */
const run = (line, folder) =>
  new Promise((done) => {
    const child = spawn("sh", ["-c", line], {
      cwd: folder,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let said = "";
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding("utf8").on("data", (data) => {
        said += data;
      });
    child.once("close", (status) => done({ status, said }));
  });

/** Starts a server on a free port, and waits until it says where it is. */
async function serve(line, folder) {
  const child = spawn("sh", ["-c", `exec ${line.replace(/ --port \d+|$/, " --port 0")}`], {
    cwd: folder,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const stop = () => {
    try {
      process.kill(-child.pid);
    } catch {
      /* it has ended */
    }
  };
  process.once("exit", stop);
  const gone = new Promise((done) => child.once("exit", done));
  const server = { said: "", stop: () => (stop(), gone) };
  server.address = await new Promise((done, fail) => {
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding("utf8").on("data", (data) => {
        server.said += data;
        const found = /http:\/\/localhost:\d+/.exec(server.said);
        if (found) done(found[0]);
      });
    child.once("exit", () => fail(new Error(`${line} ended: ${server.said}`)));
    // With a mistake in the program, `dev` waits until somebody corrects it.
    setTimeout(() => {
      stop();
      fail(new Error(`${line} had no address after 4 minutes: ${server.said}`));
    }, 240_000).unref();
  });
  return server;
}

const squeezed = (text) => text.replace(/\s+/g, " ").trim();
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text files below a folder that somebody wrote. */
function* files(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (/^(build|dist|made|node_modules|vendor|guides|\..*)$/.test(entry.name)) continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.(cinch|sql|toml|md|mdx|html|css|js|mjs|ts|vue|svelte|json)$/.test(entry.name))
      yield path;
  }
}
const places = [
  "src",
  "templates",
  "command",
  "tests/programs",
  "examples",
  "packages",
];
const known = places
  .flatMap((place) => [...files(join(framework, place))])
  .map((file) => squeezed(readFileSync(file, "utf8")));

/** Whether a file has all of this, in its order. */
const isIn = (parts) => (text) => {
  let from = 0;
  return parts.every((part) => (from = text.indexOf(part, from)) >= 0);
};

/** Does what a guide says, and gives what went wrong. */
async function follow(name, home) {
  const file = join(framework, "guides", `${name}.md`);
  const wrong = deadLinks(file);
  let folder = home,
    said = "",
    server;
  const wire = [];
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  try {
    if (goesOn[name]) {
      const [guide, project] = goesOn[name].split("/");
      folder = join(home, project);
      cpSync(join(home, "..", guide, project), folder, {
        recursive: true,
        filter: (from) => !/\/(build|dist)$/.test(from),
      });
    }
    for (const block of blocks(readFileSync(file, "utf8"))) {
      const text = block.lines.join("\n");
      const problem = (what) => wrong.push(`${basename(file)}:${block.line}: ${what}`);
      if (block.skip) said = "";
      else if (block.language === "diff") {
        const changes = join(folder, block.title);
        writeFileSync(changes, changed(readFileSync(changes, "utf8"), block.lines));
      } else if (block.title) {
        mkdirSync(dirname(join(folder, block.title)), { recursive: true });
        writeFileSync(join(folder, block.title), `${text}\n`);
      } else if (block.language === "sh") {
        said = "";
        for (const line of block.lines) {
          const to = /^cd (\S+)$/.exec(line);
          if (to) folder = join(folder, to[1]);
          else if (/^maratus (dev|serve)\b/.test(line)) {
            await server?.stop();
            server = await serve(line, folder);
          } else if (line) {
            const { status, said: more } = await run(line, folder);
            said += more;
            const last = line === block.lines.at(-1);
            if ((status === 0) === Boolean(block.fails && last))
              problem(`\`${line}\` ended with ${status}:\n${more}`);
          }
        }
      } else if (block.language === "text") {
        const pattern = new RegExp(escaped(text).replaceAll("…", "[^\\n]*"));
        if (!pattern.test(said)) problem(`the output isn't this, but\n${said}`);
      } else if (block.language === "json") wire.push(text);
      else {
        const parts = text
          .split(/^\s*…$/m)
          .map(squeezed)
          .filter(Boolean);
        const own = existsSync(folder)
          ? [...files(folder)].map((one) => squeezed(readFileSync(one, "utf8")))
          : [];
        if (![...own, ...known].some(isIn(parts))) problem(`this isn't in any file:\n${text}`);
      }
    }
    await checks[name]?.({
      home,
      folder,
      server,
      wire,
      read: (name) => readFileSync(join(folder, name), "utf8"),
      expect: (what, right, more = "") => {
        if (!right) wrong.push(`${basename(file)}: ${what} ${more}`);
      },
    });
  } catch (error) {
    wrong.push(`${basename(file)}: ${error.stack}`);
  }
  await server?.stop();
  return wrong;
}

/** Which project a guide goes on with. */
const goesOn = { testing: "live-application/lunch" };

let browser;
const open = async (address) => (await (browser ??= chrome())).open(address);
/** Waits until `maratus dev` has what was just written. It looks a few times a second. */
async function served(address) {
  const end = performance.now() + 10_000;
  while (!(await fetch(address)).ok) {
    if (performance.now() > end) throw new Error(`${address} isn't there after 10 s`);
    await new Promise((done) => setTimeout(done, 50));
  }
}
const shows = (selector, text) =>
  [...document.querySelectorAll(selector)].map((one) => one.textContent.trim()).join("|") === text;

/** What a reader should have in the end. */
const checks = {
  async install({ home, expect }) {
    expect(
      "there are five projects",
      readdirSync(home).join() === "canteen,garden,kitchen,lunch,votes",
      readdirSync(home),
    );
  },
  async "static-site"({ folder, read, server, expect }) {
    expect(
      "the tip is shown as one",
      read("dist/posts/compost/index.html").includes("Worms don’t like onions."),
    );
    expect(
      "the link leads to a page",
      read("dist/posts/compost/index.html").includes('<a href="/posts/hello/">first post</a>'),
    );
    expect(
      "there are feeds",
      ["feed.xml", "rss.xml", "sitemap.xml"].every((name) =>
        existsSync(join(folder, "dist", name)),
      ),
    );
    expect(
      "it has a layout of its own",
      ["<title>Compost in The garden</title>", '<li><a href="/posts/">Posts</a></li>', "<p>Grown by Vera</p>"].every((part) =>
        read("dist/posts/compost/index.html").includes(part),
      ),
      read("dist/posts/compost/index.html"),
    );
    const page = await open(`${server.address}/posts/compost/`);
    // The server looks for changes a few times a second, and then the page loads again.
    await page.until(shows, { given: ["h1", "Compost"] });
  },
  async markdown({ read, expect }) {
    const page = read("dist/index.html");
    const parts = ["“Quotes” become curly, and – as well as — dashes", 'href="#code-with-a-title"', '<h2 id="code-with-a-title">', '<p class="callout-title">Worms</p>', "<summary>What do they like?</summary>", "<figcaption>worms.py</figcaption>", "<table>", 'type="checkbox"', "<kbd>Ctrl</kbd>", "Any old wood will do."];
    const missing = parts.filter((one) => !page.includes(one));
    expect("everything shows", !missing.length, missing);
  },
  async decks({ server, expect }) {
    // The last file in the guide
    await served(`${server.address}/deck.css`);
    const first = await open(`${server.address}/sourdough/#/3`);
    await first.until(shows, { given: [".present h2", "It comes with the flour"] });
    const page = await open(`${server.address}/everything/#/start`);
    await page.until(() => document.querySelector(".reveal.ready .present h1"));
    expect("it has the font of deck.css", await page.run(() => getComputedStyle(document.querySelector(".present h1")).fontFamily.startsWith("Georgia")));
    const count = () => document.querySelectorAll(".slides > section").length;
    expect("ten slides are there", (await page.run(count)) === 10, await page.run(count));
    const isAt = (number) => location.hash === `#/${number}`;
    for (const number of [2, 3]) {
      await page.press("ArrowRight");
      await page.until(isAt, { given: [number] });
    }
    await page.press("ArrowRight");
    await page.until(() => document.querySelector(".present .fragment.visible"));
    expect("the paragraph comes before the next slide", await page.run(isAt, 3));
    const whole = await open(`${server.address}/everything/?long#/start`);
    expect("the long one has another", (await whole.run(count)) === 11, await whole.run(count));
    const short = await open(`${server.address}/short/#/2`);
    await short.until(shows, { given: [".present h2", "Thank you"] });
    const front = await open(`${server.address}/`);
    await front.until(() => document.querySelector('a[href="/sourdough/"]'));
    const problems = [first, page, whole, short, front].flatMap((one) => one.problems);
    expect("the pages have nothing to complain about", !problems.length, problems);
  },
  async javascript({ server, expect }) {
    const page = await open(`${server.address}/posts/frost/`);
    await page.until(shows, { given: ["output", "After 14 days, the frost is 60 cm deep."] });
    const after = await page.run(() => {
      const slider = document.querySelector("frozen-ground input");
      slider.value = 0;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      return document.querySelector("frozen-ground output").value;
    });
    expect("the slider works it out again", after === "After 0 days, the frost is 0 cm deep.", after);
    expect("the page has nothing to complain about", !page.problems.length, page.problems);
  },
  async "live-application"({ server, wire, expect }) {
    const [vera, edda] = await Promise.all([open(server.address), open(server.address)]);
    const connected = () => document.documentElement.dataset.live === "connected";
    // The server has compiled what the guide wrote, and the pages have come back.
    for (const page of [vera, edda])
      await page.until(() => document.querySelector("form") && globalThis.maratusHooks?.count, { limit: 90_000 });
    await vera.until(connected);
    await vera.run(() => {
      globalThis.heard = [];
      line.hear = (data, pass) => (globalThis.heard.push(data), pass());
    });
    await vera.click("li button");
    await edda.until(shows, { given: ["output", "1|0|0"] });
    expect("a number is marked when it changes", await edda.run(() => document.querySelector("output").getAnimations().length === 1));
    await vera.click("input");
    for (const more of [() => document.querySelectorAll("li").length === 4, () => document.querySelector("[role=status]").textContent !== ""]) {
      await vera.type("Pizza");
      await vera.press("Enter");
      await vera.until(more);
      expect("the cursor stays in the field", await vera.run(() => document.activeElement.name === "name"));
    }
    await edda.until(shows, { given: ["li button", "Soup|Salad|Sandwich|Pizza"] });
    expect("the last answer is the one in the guide", (await vera.run(() => globalThis.heard.at(-1))) === wire[0], await vera.run(() => globalThis.heard.at(-1)));
    expect("the pages have nothing to complain about", !vera.problems.length && !edda.problems.length, [...vera.problems, ...edda.problems]);
    const wrong = [...(await vera.differences()), ...(await edda.differences())];
    expect("the pages are what the server has sent", !wrong.length, wrong);
  },
  async "site-with-a-program"({ read, expect }) {
    const page = (name) => read(`dist/${name}index.html`);
    expect("a recipe says how long it takes", page("recipes/pancakes/").includes("<p>20 minutes, easy</p>"));
    expect(
      "it's in the list, and under its tag",
      ["recipes/", "tags/breakfast/"].every((name) =>
        /<a href="\/recipes\/pancakes\/">Pancakes<\/a><\/span>\s*<p>20 minutes, easy<\/p>/.test(page(name)),
      ),
      page("recipes/"),
    );
    expect(
      "its own layout, with everything in the menu",
      page("").replace(/>\s+</g, "><").includes('<nav aria-label="Site"><ul><li><a href="/posts/">Posts</a></li><li><a href="/recipes/">Recipes</a></li><li><a href="/cups/">Cups</a></li></ul></nav>') &&
        page("").includes('<footer class="page-foot"><p>Cooked and written by Edda</p></footer>'),
      page(""),
    );
    expect("a page from other data", page("cups/").includes("<tr><td>Sugar</td><td>200</td></tr>"), page("cups/"));
  },
};

const names = wanted.length
  ? wanted
  : readdirSync(join(framework, "guides")).map((name) => name.replace(/\.md$/, ""));
const waiting = new Set(names);
for (const name of names) if (goesOn[name]) waiting.add(goesOn[name].split("/")[0]);
const finished = new Set();
let failed = 0;
for (const one of deadLinks(join(framework, "README.md"))) {
  console.log(one);
  failed++;
}
// Compiling takes a processor for each guide.
await Promise.all(
  Array.from({ length: Math.min(8, Math.ceil(availableParallelism() / 4)) }, async () => {
    while (waiting.size) {
      const name = [...waiting].find((one) => !goesOn[one] || finished.has(goesOn[one].split("/")[0]));
      if (!name) {
        await new Promise((done) => setTimeout(done, 200));
        continue;
      }
      waiting.delete(name);
      const start = performance.now();
      const wrong = await follow(name, join(resolve(out), name));
      finished.add(name);
      console.log(
        wrong.length ? "FAIL" : "ok  ",
        name,
        `(${Math.round((performance.now() - start) / 1000)} s)`,
      );
      for (const one of wrong) console.log(one.replace(/^/gm, "     "));
      if (wrong.length) failed++;
    }
  }),
);
await (await browser)?.close();
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
