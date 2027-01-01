// Follow the instructions in the guides from top to bottom, with a new folder for each guide:
//
//     node tests/guides.mjs COMMAND FOLDER [GUIDE]...
//
// COMMAND is maratus. The code blocks in a guide are interpreted as follows:
//
// - `sh` is run line by line. `maratus dev`, `maratus serve` and `maratus docs dev` run until the
//   next one is started, or until the end of the guide. They're on a free port, which also replaces
//   the usual one in other lines. With `fails` after `sh`, the last line has to fail
// - `text` is a part of the output of the previous commands, with … for anything
// - a block with title="FILE" is a complete file, which is written there
// - `diff` with a title is a change to that file. A line with only … stands for any lines before
//   the next part
// - `json` is a message that was sent over the network, for comparison in the checks
// - `cinch` with a first line that starts with `>` contains examples, which are run in the test
//   `examples` of tests/run.sh
// - any other block has to be contained in a file of the project or of this repository, apart from
//   white space. A line with only … stands for omitted lines
//
// A block with `skip` after the language is ignored. Files in links have to exist.
//
// After that, there are the checks below, with the project from the guide. A guide can also
// continue with the project of another one.
import { spawn } from "node:child_process";
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { chrome, whichChrome } from "./tools/chrome.mjs";

const [command, out, ...wanted] = process.argv.slice(2);
if (!whichChrome()) {
  console.log("There's no Chrome here. Set CHROME to one");
  process.exit(77);
}
const framework = resolve(import.meta.dirname, "..");
const texts = (name) => globSync(`{.,packages/*}/${name}`, { cwd: framework }).map((file) => join(framework, file));
/** The files of the guides, including those of packages, by name. */
const guides = new Map(texts("guides/*.md").map((file) => [basename(file, ".md"), file]));
const env = { ...process.env, PATH: `${dirname(resolve(command))}:${process.env.PATH}` };

/** The code blocks in a guide, with the line number of each. */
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

/** The text after these changes. The old lines of each change have to occur exactly once. */
function changed(source, lines) {
  const places = [[]];
  for (const line of lines) line === "…" ? places.push([]) : places.at(-1).push(line);
  for (const place of places) {
    const without = (mark) =>
      place.filter((line) => line[0] !== mark).map((line) => line.slice(1)).join("\n");
    const before = `\n${without("+")}\n`;
    const count = `\n${source}`.split(before).length - 1;
    if (count !== 1) throw new Error(`this occurs ${count} times:${before}`);
    source = `\n${source}`.replace(before, () => `\n${without("-")}\n`).slice(1);
  }
  return source;
}

/** The broken links in a file, including links to headings. */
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
      wrong.push(`${basename(file)}: broken link to ${to}`);
  }
  return wrong;
}

/** Run a line in a folder, and return the exit status and the output. */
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

/** Start a server on a free port, and wait until the address is printed. */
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
  let late;
  server.address = await new Promise((done, fail) => {
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding("utf8").on("data", (data) => {
        server.said += data;
        const found = /http:\/\/localhost:\d+/.exec(server.said);
        if (found) done(found[0]);
      });
    child.once("exit", () => fail(new Error(`${line} ended: ${server.said}`)));
    // After an error in the program, `dev` waits until it's corrected.
    late = setTimeout(() => {
      stop();
      fail(new Error(`no address from ${line} after 4 minutes: ${server.said}`));
    }, 240_000);
  }).finally(() => clearTimeout(late));
  return server;
}

/** The address of a server in the guides. */
const usual = "http://localhost:4000";
const squeezed = (text) => text.replace(/\s+/g, " ").trim();
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text files below a folder, without generated ones. */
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

/** Whether a file contains all of these parts, in this order. */
const isIn = (parts) => (text) => {
  let from = 0;
  return parts.every((part) => (from = text.indexOf(part, from)) >= 0);
};

/** Follow the instructions in a guide, and return the errors. */
async function follow(name, home) {
  const file = guides.get(name);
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
          else if (/^maratus (docs )?(dev|serve)\b/.test(line)) {
            await server?.stop();
            server = await serve(line, folder);
          } else if (line) {
            const address = server?.address ?? usual;
            const { status, said: more } = await run(line.replaceAll(usual, address), folder);
            said += more.replaceAll(address, usual);
            const last = line === block.lines.at(-1);
            if ((status === 0) === Boolean(block.fails && last))
              problem(`\`${line}\` ended with ${status}:\n${more}`);
          }
        }
      } else if (block.language === "text") {
        const pattern = new RegExp(escaped(text).replaceAll("…", "[^\\n]*"));
        if (!pattern.test(said)) problem(`this isn't in the output, which is\n${said}`);
      } else if (block.language === "json") wire.push(text);
      else if (block.language === "cinch" && text.startsWith("> ")) continue;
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

/** The guides that continue with the project of another one. */
const goesOn = {
  testing: "live-application/lunch",
  components: "live-application/lunch",
  api: "resources/shelf",
  history: "accounts/canteen",
};

let browser;
const open = async (address) => (await (browser ??= chrome())).open(address);
/**
 * Wait until the last change is served by `maratus dev`, which checks for changes a few times per
 * second.
 */
async function served(address) {
  const end = performance.now() + 10_000;
  while (!(await fetch(address)).ok) {
    if (performance.now() > end) throw new Error(`${address} isn't available after 10 s`);
    await new Promise((done) => setTimeout(done, 50));
  }
}
const shows = (selector, text) =>
  [...document.querySelectorAll(selector)].map((one) => one.textContent.trim()).join("|") === text;

/** The expected results of the guides. */
const checks = {
  async install({ home, expect }) {
    expect(
      "there are five projects",
      readdirSync(home).join() === "canteen,garden,kitchen,lunch,votes",
      readdirSync(home),
    );
    // The last kind of project, which is described in another guide
    await run("maratus new pages --html", home);
    const tested = readdirSync(home).filter((one) => existsSync(join(home, one, "tests")));
    expect("four kinds of projects have tests", tested.join() === "canteen,lunch,pages,votes", tested);
    await Promise.all(
      tested.map(async (one) => {
        const { status, said } = await run("maratus test", join(home, one));
        expect(`the tests of the new project ${one} pass`, status === 0, `\n${said}`);
      }),
    );
  },
  async documentation({ folder, server, expect }) {
    const page = async (name) => (await fetch(`${server.address}/${name}`)).text();
    const module = await page("modules/kitchen.html");
    expect("the results are on the page of the module", module.includes(">780</span>") && !module.includes("example fails"), module);
    expect("the README leads to the name", (await page("")).includes('<a href="modules/kitchen.html#v-total">total weight</a>'), await page(""));
    expect("there's a Markdown version", (await page("modules/kitchen.md")).includes("> total dough\n390\n"), await page("modules/kitchen.md"));
    const part = await open(`${server.address}/modules/kitchen/page.html`);
    await part.until(() => {
      const list = document.querySelector("#v-ingredients iframe")?.contentDocument?.querySelector(".ingredients");
      return list?.textContent.includes("300 g flour") && getComputedStyle(list).borderTopStyle === "solid";
    });
    expect("the manual is in the folder for its version", existsSync(join(folder, "public/edda/kitchen/0.1.0/index.html")));
  },
  async "static-site"({ folder, read, server, expect }) {
    expect(
      "the callout has the class for a tip",
      read("dist/posts/compost/index.html").includes("Worms don’t like onions."),
    );
    expect(
      "the target of the link exists",
      read("dist/posts/compost/index.html").includes('<a href="/posts/hello/">first post</a>'),
    );
    expect(
      "there are feeds",
      ["feed.xml", "rss.xml", "sitemap.xml"].every((name) =>
        existsSync(join(folder, "dist", name)),
      ),
    );
    expect(
      "the page has the new layout",
      ["<title>Compost in The garden</title>", '<li><a href="/posts/">Posts</a></li>', "<p>Grown by Vera</p>"].every((part) =>
        read("dist/posts/compost/index.html").includes(part),
      ),
      read("dist/posts/compost/index.html"),
    );
    const page = await open(`${server.address}/posts/compost/`);
    // The server checks for changes a few times per second, and then the page is reloaded.
    await page.until(shows, { given: ["h1", "Compost"] });
  },
  async markdown({ read, expect }) {
    const page = read("dist/index.html");
    const parts = ["“Quotes” become curly, and – as well as — dashes", 'href="#code-with-a-title"', '<h2 id="code-with-a-title">', '<p class="callout-title">Worms</p>', "<summary>What do they like?</summary>", "<figcaption>worms.py</figcaption>", "<table>", 'type="checkbox"', "<kbd>Ctrl</kbd>", "Any old wood will do."];
    const missing = parts.filter((one) => !page.includes(one));
    expect("everything shows", !missing.length, missing);
  },
  async slides({ server, expect }) {
    // The last file in the guide
    await served(`${server.address}/deck.css`);
    const first = await open(`${server.address}/talks/sourdough/#/3`);
    await first.until(shows, { given: [".present h2", "It comes with the flour"] });
    const page = await open(`${server.address}/talks/everything/#/start`);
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
    expect("a step is displayed before the next slide", await page.run(isAt, 3));
    const whole = await open(`${server.address}/talks/everything/?long#/start`);
    expect("there's one more slide with ?long", (await whole.run(count)) === 11, await whole.run(count));
    const short = await open(`${server.address}/talks/short/#/2`);
    await short.until(shows, { given: [".present h2", "Thank you"] });
    const front = await open(`${server.address}/talks/`);
    await front.until(() => document.querySelector('main a[href="/talks/sourdough/"]') && document.querySelector('nav a[href="/talks/"]'));
    const problems = [first, page, whole, short, front].flatMap((one) => one.problems);
    expect("there are no errors in the console", !problems.length, problems);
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
    expect("the result is computed again for the slider", after === "After 0 days, the frost is 0 cm deep.", after);
    expect("there are no errors in the console", !page.problems.length, page.problems);
  },
  async "live-application"({ server, wire, expect }) {
    const [vera, edda] = await Promise.all([open(server.address), open(server.address)]);
    const connected = () => document.documentElement.dataset.live === "connected";
    // The code from the guide has been compiled, and the pages are connected again.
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
      expect("the focus remains in the field", await vera.run(() => document.activeElement.name === "name"));
    }
    await edda.until(shows, { given: ["li button", "Soup|Salad|Sandwich|Pizza"] });
    expect("the last response is the one in the guide", (await vera.run(() => globalThis.heard.at(-1))) === wire[0], await vera.run(() => globalThis.heard.at(-1)));
    expect("there are no errors in the console", !vera.problems.length && !edda.problems.length, [...vera.problems, ...edda.problems]);
    const wrong = [...(await vera.differences()), ...(await edda.differences())];
    expect("the pages are the same as on the server", !wrong.length, wrong);
  },
  async components({ server, expect }) {
    const page = await open(`${server.address}/orders`);
    await page.until(() => document.documentElement.dataset.live === "connected" && document.querySelector("[role=combobox]"));
    const order = async (words) => {
      await page.click("[role=combobox]");
      await page.type(words);
      await page.until(() => document.querySelectorAll("[role=option]").length === 1);
      await page.press("Enter");
      // An open list would be in front of the button.
      await page.press("Tab");
      await page.click("main button.main");
    };
    await page.click("[value=Salad]");
    await order("kau");
    await page.until(shows, { given: ["tbody :is(th, td)", "Bashir Kaur|Salad|"] });
    await order("bash");
    await page.until(shows, { given: [".problem", "Problem: Bashir Kaur has already ordered."] });
    await page.click("[commandfor=clear]");
    await page.click("dialog .danger");
    await page.until(() => !document.querySelector("dialog").open && !document.querySelector("tbody tr"));
    expect("the message is that of the dialog", await page.run(shows, ".notice, .problem", "Removed."));
    expect("there are no errors in the console", !page.problems.length, page.problems);
  },
  async api({ server, expect }) {
    const status = (method, path) => fetch(server.address + path, { method }).then((answer) => answer.status, () => "nothing");
    // The last change is compiled by `maratus dev`, and then there's no response for a moment while the
    // application is restarted.
    const end = performance.now() + 90_000;
    while ((await status("GET", "/api/loans")) !== 404 && performance.now() < end)
      await new Promise((done) => setTimeout(done, 200));
    const found = [];
    for (const [method, path] of [["GET", "/api/loans"], ["GET", "/api/books"], ["POST", "/api/books"]])
      found.push(await status(method, path));
    expect("only books can be read at the end", found.join() === "404,200,405", found);
  },
  async history({ server, expect }) {
    const page = await open(/sign in as admin@example\.org, open (\S+)/.exec(server.said)[1]);
    await page.click("main button");
    await page.until(() => location.pathname === "/account");
    // The last change is compiled by `maratus dev`. A page can't be opened while the application is
    // restarted.
    const end = performance.now() + 90_000;
    do {
      if (performance.now() > end) throw new Error(`the last change isn't served:\n${server.said}`);
      await new Promise((done) => setTimeout(done, 200));
      await page.go(`${server.address}/accounts`).catch(() => {});
    } while (!(await page.run(() => document.querySelector("main table")?.innerText.includes("Last change"))));
    await page.go(`${server.address}/accounts/1/edit`);
    await page.click("#f-name");
    await page.type(" Lovelace");
    await page.click("main button.main");
    await page.until(() => document.querySelector(".entries"));
    const text = () => page.run((space) => document.querySelector("main").innerText.replace(new RegExp(space, "g"), " "), "\\s+");
    const row = await text();
    expect("the change is on the page of the account", /Edit by Admin Lovelace, [^]*Name from Admin to Admin Lovelace/.test(row), row);
    await page.go(`${server.address}/history`);
    const all = await text();
    expect("and in the list", /Admin Lovelace Accounts Edit Admin Lovelace/.test(all), all);
    await page.go(`${server.address}/accounts`);
    expect("the time of the last change is a calculated field", await page.run(() => document.querySelectorAll("tbody time").length === 1), await text());
  },
  async "site-with-a-program"({ read, expect }) {
    const page = (name) => read(`dist/${name}index.html`);
    expect("the time is on the page of a recipe", page("recipes/pancakes/").includes("<p>20 minutes, easy</p>"));
    expect(
      "it's in the list, and under its tag",
      ["recipes/", "tags/breakfast/"].every((name) =>
        /<a href="\/recipes\/pancakes\/">Pancakes<\/a><\/span>\s*<time.*<\/time>\s*<p>20 minutes, easy<\/p>/.test(page(name)),
      ),
      page("recipes/"),
    );
    expect(
      "the new layout, with all entries in the menu",
      page("").replace(/>\s+</g, "><").includes('<nav aria-label="Site"><ul><li><a href="/cups/">Cups</a></li><li><a href="/posts/">Posts</a></li><li><a href="/recipes/">Recipes</a></li></ul></nav>') &&
        page("").includes('<footer class="page-foot"><p>Cooked and written by Edda</p></footer>'),
      page(""),
    );
    expect("a page from other data", page("cups/").includes("<tr><td>Sugar</td><td>200</td></tr>"), page("cups/"));
    expect("a redirect", page("pancakes/").includes('content="0;url=/recipes/pancakes/"'), page("pancakes/"));
  },
};

const names = wanted.length ? wanted : [...guides.keys()];
const waiting = new Set(names);
for (const name of names) if (goesOn[name]) waiting.add(goesOn[name].split("/")[0]);
const finished = new Set();
let failed = 0;
for (const one of texts("README.md").flatMap(deadLinks)) {
  console.log(one);
  failed++;
}
// Compiling uses one processor for each guide.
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
