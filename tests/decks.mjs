// Decks in a real Chrome, with a real mouse and real keys.
//
//     node tests/decks.mjs PROGRAM FOLDER
//
// PROGRAM is tests/programs/decks.cinch, built. It makes a site of the decks in tests/decks/talks
// in FOLDER, and serves it.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { chrome, whichChrome } from "./tools/chrome.mjs";

const [program, folder] = process.argv.slice(2).map((file) => resolve(file));
if (!whichChrome()) {
  console.log("There's no Chrome here. Set CHROME to one");
  process.exit(77);
}
let failed = 0;
const tell = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, passed ? "" : more);
};
const pause = (time) => new Promise((done) => setTimeout(done, time));

rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
console.log(
  execFileSync(program, ["build", "--out", join(folder, "site")], { encoding: "utf8" }).trim(),
);
const server = spawn(program, ["serve", "--port", "0", "--out", join(folder, "site")]);
process.once("exit", () => server.kill());
const address = await new Promise((done, stop) => {
  let said = "";
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (data) => {
      said += data;
      const found = /http:\/\/[\w.]+:\d+/.exec(said);
      if (found) done(found[0]);
    });
  server.once("exit", () => stop(new Error(`the server ended: ${said}`)));
});

// A page may film itself without asking, and `talks.test` is a name for this machine that isn't a
// secure place, like a laptop's address in a lecture hall.
const browser = await chrome({
  flags: ["--auto-accept-this-tab-capture", "--host-resolver-rules=MAP talks.test 127.0.0.1"],
});

/** Opens a deck in the size that its slides have, for a person who may have seen it before. */
async function openDeck(path, { at = address, greeted = true, media = {} } = {}) {
  const page = await browser.open(undefined, { width: 1280, height: 720 });
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.send("Emulation.setEmulatedMedia", {
    features: Object.entries(media).map(([name, value]) => ({ name, value })),
  });
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `Object.defineProperty(navigator, "webdriver", { value: false });
      ${greeted ? `sessionStorage.setItem("cinchweb:greeted:" + location.pathname, "yes");` : ""}
      globalThis.heard = [];
      document.addEventListener("cinchweb:slide", ({ detail }) => heard.push(detail));`,
  });
  page.saves = mkdtempSync(join(folder, "saved-"));
  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: page.saves });
  await page.send("Page.navigate", { url: at + path });
  await page.until(isReady);
  return page;
}

/** Presses a key as a keyboard does it. */
async function press(page, key, { shift = false } = {}) {
  const codes = { ArrowRight: 39, ArrowLeft: 37, Escape: 27 };
  const windowsVirtualKeyCode = codes[key] ?? key.toUpperCase().charCodeAt(0);
  const code = codes[key] ? key : /\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`;
  for (const type of ["keyDown", "keyUp"])
    await page.send("Input.dispatchKeyEvent", {
      type,
      key: shift ? key.toUpperCase() : key,
      code,
      windowsVirtualKeyCode,
      modifiers: shift ? 8 : 0,
    });
}

const mouse = (page, type, x, y) =>
  page.send("Input.dispatchMouseEvent", {
    type,
    x,
    y,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: 1,
  });
/** Moves the mouse from one place to another with its button down. */
async function drag(page, [x, y], [toX, toY]) {
  await mouse(page, "mousePressed", x, y);
  for (let i = 1; i <= 12; i++)
    await mouse(page, "mouseMoved", x + ((toX - x) * i) / 12, y + ((toY - y) * i) / 12);
  await mouse(page, "mouseReleased", toX, toY);
}

// What runs in the page

const isReady = () => document.querySelector(".reveal.ready") && globalThis.heard?.length > 0;
/** Whether there's ink at a place of the window. */
const inked = (x, y) => {
  const canvas = document.querySelector(".deck-board canvas");
  return canvas.getContext("2d").getImageData(x, y, 1, 1).data[3] > 200;
};
const present = () =>
  [...document.querySelectorAll(".slides > section")].findIndex((one) => one.matches(".present")) +
  1;
const isAt = (wanted) => location.hash === `#/${wanted}`;

/** The picture that a page has saved. Chrome gives a file its name once it's complete. */
async function saved({ saves }) {
  const end = performance.now() + 5000;
  for (;;) {
    const name = readdirSync(saves).find((one) => one.endsWith(".png"));
    if (name) {
      const picture = readFileSync(join(saves, name));
      return {
        name,
        picture: picture.toString("base64"),
        width: picture.readUInt32BE(16),
        height: picture.readUInt32BE(20),
      };
    }
    if (performance.now() > end)
      throw new Error(`there's no picture among [${readdirSync(saves)}]`);
    await pause(20);
  }
}
/** The colour at a place of a saved picture. */
const colourOf = async (picture, x, y) => {
  const image = new Image();
  image.src = `data:image/png;base64,${picture}`;
  await image.decode();
  const sheet = new OffscreenCanvas(image.width, image.height).getContext("2d");
  sheet.drawImage(image, 0, 0);
  return [...sheet.getImageData(x, y, 1, 1).data];
};

/** Where the words of the first of each of these are on a slide. */
const boxes = (selectors) =>
  selectors.map((selector) => {
    const range = document.createRange();
    const one = document.querySelector(".present").querySelector(selector);
    if (one.matches("[style], .deck-timer")) range.selectNode(one);
    else range.selectNodeContents(one);
    const { left, top, right, bottom } = range.getBoundingClientRect();
    return { left, top, right, bottom };
  });

/** The colour of each text in the window, and a place beside it on the same slide. */
const texts = (selector) => {
  const dot = new OffscreenCanvas(1, 1).getContext("2d");
  return [...document.querySelectorAll(selector)].flatMap((text) => {
    const { top, right, bottom } = (text.closest("section") ?? text).getBoundingClientRect();
    if (right < 10 || right > innerWidth) return [];
    dot.fillStyle = getComputedStyle(text).color;
    dot.fillRect(0, 0, 1, 1);
    const colour = [...dot.getImageData(0, 0, 1, 1).data];
    return [{ colour, at: [right - 5, (top + bottom) / 2] }];
  });
};

/** Each text of a deck with its colour and that of what it's on. All slides get this class first. */
const written = (kind) => {
  const dot = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const mixed = (...colours) => {
    for (const colour of colours) {
      dot.fillStyle = colour;
      dot.fillRect(0, 0, 1, 1);
    }
    return [...dot.getImageData(0, 0, 1, 1).data];
  };
  return [...document.querySelectorAll(".slides > section")].flatMap((slide) => {
    slide.classList.remove("impact", "dark", "light", "small", "centered");
    if (kind) slide.classList.add(kind);
    const words = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
    const found = [];
    for (let one; (one = words.nextNode());) {
      if (one.data.trim() === "") continue;
      const grounds = [];
      for (let up = one.parentElement; up; up = up.parentElement)
        grounds.unshift(getComputedStyle(up).backgroundColor);
      const { color } = getComputedStyle(one.parentElement);
      found.push({
        text: one.data.trim(),
        colours: [mixed("white", ...grounds), mixed("white", ...grounds, color)],
      });
    }
    return found;
  });
};

/** The colours at places of the window. */
async function seen(page, ...places) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  return Promise.all(places.map((place) => page.run(colourOf, data, ...place)));
}

/** How well one colour can be read on another, from 1 to 21, as the accessibility guidelines have it */
function contrast(...colours) {
  const [darker, lighter] = colours
    .map(([red, green, blue]) => {
      const [r, g, b] = [red, green, blue].map((one) =>
        one / 255 <= 0.04045 ? one / 255 / 12.92 : ((one / 255 + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    })
    .sort((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}

const tests = {
  async "keys go through the slides, and the address goes along"({ check, open }) {
    const page = await open("/castles/");
    check(
      "four of the five slides are there",
      (await page.run(() => heard[0].total)) === 4,
      await page.run(() => heard),
    );
    await press(page, "ArrowRight");
    await page.until(isAt, { given: [2] });
    await press(page, "ArrowRight");
    await page.until(isAt, { given: [3] });
    await press(page, "ArrowLeft");
    await page.until(isAt, { given: [2] });
    check(
      "others hear about each slide",
      (await page.run(() => heard.map(({ index, title }) => `${index} ${title}`).join())) ===
        "1 A castle,2 The tower,3 The tower,2 The tower",
      await page.run(() => heard),
    );
    await page.run(() => document.querySelector("a[href='#/start']").click());
    await page.until(() => document.querySelector("#start.present"));
    check("a link leads to the slide with this id", true);
    const long = await open("/castles/?long");
    check("an address can ask for more slides", (await long.run(() => heard[0].total)) === 5);
  },

  async "what's on a slide decides where it goes"({ check, open }) {
    const page = await open("/bread/#/2");
    const picture = await page.run(() => {
      const { x, y, width, height } = document
        .querySelector(".present img")
        .getBoundingClientRect();
      return {
        x,
        y,
        width,
        height,
        page: document.querySelector(".present").getBoundingClientRect().height,
      };
    });
    check(
      "a picture alone gets the whole slide",
      picture.x === 0 && picture.y === 0 && picture.width === 1280 && picture.height === 720,
      picture,
    );
    await press(page, "ArrowRight");
    await page.until(isAt, { given: [3] });
    const sentence = await page.run(() => {
      const one = document.querySelector(".present p");
      const { top, bottom } = one.getBoundingClientRect();
      return {
        size: Number.parseFloat(getComputedStyle(one).fontSize),
        middle: (top + bottom) / 2,
      };
    });
    check(
      "a sentence alone is large, and in the middle",
      sentence.size > 60 && Math.abs(sentence.middle - 360) < 2,
      sentence,
    );
    await press(page, "ArrowRight");
    await page.until(isAt, { given: [4] });
    const loaded = () =>
      performance.getEntriesByType("resource").some(({ name }) => name.endsWith("%27s%20plan.svg"));
    await page.until(loaded);
    const [behind] = await seen(page, [1200, 100]);
    check("a background has the whole slide", behind.join() === "29,111,214,255", behind);
  },

  async "every slide has the same columns"({ check, open }) {
    const page = await open("/places/#/1");
    await page.run(() => document.fonts.ready);
    const [title, text, label, note, item, cell, line] = await page.run(boxes, [
      "h2",
      "section > p",
      ".callout-title",
      ".callout p + p",
      "li",
      "th",
      "code",
    ]);
    const near = (one, other) => Math.abs(one - other) < 1;
    check(
      "headings, code, tables and the titles of callouts start at the margin",
      [title, label, cell, line].every(({ left }) => near(left, 64)),
      { title, label, cell, line },
    );
    check(
      "texts start at the same place further in",
      [note, item].every(({ left }) => near(left, text.left)) && text.left > 200,
      { text, note, item },
    );
    check("the title of a callout is beside its text", near(label.top, note.top), { label, note });

    await press(page, "ArrowRight");
    await page.until(isAt, { given: [2] });
    const [short, long, list, sentence, credit] = await page.run(boxes, [
      ".columns > :first-child h3",
      ".columns > :last-child h3",
      ".columns li",
      ".columns p",
      "[style*=absolute]",
    ]);
    check(
      "below headings of one line and of two, texts start in the same row",
      long.bottom - long.top > 1.8 * (short.bottom - short.top) && near(list.top, sentence.top),
      { short, long, list, sentence },
    );
    check(
      "something with a place of its own has it on the whole slide",
      near(credit.right, 1270) && near(credit.bottom, 714),
      credit,
    );

    await press(page, "ArrowRight");
    await page.until(isAt, { given: [3] });
    const [timer, numbers] = await page.run(boxes, [".deck-timer", ".deck-timer span"]);
    check(
      "a timer is in the corner, and its numbers end at the margin",
      near(timer.right, 1280) && near(timer.bottom, 720) && near(numbers.right, 1216),
      { timer, numbers },
    );
  },

  async "the look has its own fonts, and any rule of a site goes before it"({ check, open }) {
    const page = await open("/places/#/1");
    const fonts = await page.run(async () => {
      await document.fonts.ready;
      const loaded = [...document.fonts].filter(({ status }) => status === "loaded");
      return [...new Set(loaded.map(({ family }) => family.replaceAll('"', "")))].sort();
    });
    check("they're there", fonts.join() === "Overpass,Overpass Mono", fonts);
    const letters = await page.run(() => {
      const words = document.querySelector(".present code").firstChild;
      const range = document.createRange();
      return ["echo", "flour"].map((word) => {
        const at = document.querySelector(".present code").textContent.indexOf(word);
        const inside = words.data ? words : words.firstChild;
        range.setStart(inside, at);
        range.setEnd(inside, at + word.length);
        return range.getBoundingClientRect().width / word.length;
      });
    });
    check("in code, two letters never share a place", Math.abs(letters[0] - letters[1]) < 0.01, {
      letters,
    });
    const colours = await page.run(() => {
      const style = document.createElement("style");
      style.textContent = ":root { --quiet: rgb(4, 5, 6) } h2 { color: rgb(1, 2, 3) }";
      document.head.prepend(style);
      return ["h2", "th"].map((one) => getComputedStyle(document.querySelector(one)).color);
    });
    check(
      "short selectors and an earlier place don't matter",
      colours.join() === "rgb(1, 2, 3),rgb(4, 5, 6)",
      colours,
    );
  },

  async "the speaker has notes in a window of their own"({ check, open }) {
    const page = await open("/castles/");
    await press(page, "s");
    // The same name gives the same window again.
    const say = (wanted) => {
      const notes = window
        .open("", "reveal.js - Notes")
        ?.document.querySelector(".speaker-controls-notes");
      return (
        notes &&
        (notes.matches(".hidden") ? "" : notes.querySelector(".value").textContent.trim()) ===
          wanted
      );
    };
    await page.until(say, { given: ["Say hello, and mention the plan."] });
    check("they're there", true);
    await press(page, "ArrowRight");
    await page.until(say, { given: [""] });
    check("they go along with the slides", true);
  },

  async "a mouse draws, also outside of the window"({ check, open }) {
    const page = await open("/castles/#/2");
    await press(page, "w");
    await drag(page, [900, 300], [1270, 300]);
    check("there's a line", await page.run(inked, 1000, 300));
    await mouse(page, "mousePressed", 1000, 400);
    await mouse(page, "mouseMoved", 1500, 400);
    await mouse(page, "mouseReleased", 1500, 400);
    await mouse(page, "mouseMoved", 700, 500);
    await pause(100);
    check("a line can leave the window", await page.run(inked, 1200, 400));
    check(
      "and ends there",
      !(await page.run(inked, 1000, 480)) && !(await page.run(inked, 720, 500)),
    );
    check("the slide stays", (await page.run(present)) === 2);
    await press(page, "d");
    const board = await saved(page);
    check(
      "D saves the board",
      board.width === 1280 &&
        board.height === 720 &&
        /^whiteboard-\d{8}-\d{6}\.png$/.test(board.name),
      board.name,
    );
    check(
      "with its colour",
      (await page.run(colourOf, board.picture, 20, 20))[3] === 255 &&
        (await page.run(colourOf, board.picture, 1000, 300))[0] < 60,
    );
    await press(page, "Escape");
  },

  async "an ink stands out from what it's on"({ check, open }) {
    const light = { "prefers-color-scheme": "light" };
    const dark = { "prefers-color-scheme": "dark" };
    for (const media of [light, dark, { ...dark, "forced-colors": "active" }]) {
      const page = await open("/bread/#/3", { media });
      for (const surface of ["board", "slide"]) {
        await press(page, "w", { shift: surface === "slide" });
        await drag(page, [100, 600], [500, 600]);
        // While all these pages open at once, a picture can be older than the line.
        const end = performance.now() + 5000;
        let found;
        do found = contrast(...(await seen(page, [300, 600], [300, 560])));
        while (found <= 7 && performance.now() < end);
        const on = `on the ${surface} with ${Object.values(media).join(" and ")}`;
        check(on, found > 7, `a contrast of ${found}`);
      }
    }
  },

  async "every kind of text can be read on every kind of slide"({ check, open }) {
    for (const scheme of ["light", "dark"]) {
      const page = await open("/kinds/", { media: { "prefers-color-scheme": scheme } });
      for (const kind of ["", "impact", "dark", "light"]) {
        const found = await page.run(written, kind);
        const worst = found
          .map(({ text, colours }) => ({ text, contrast: contrast(...colours) }))
          .reduce((one, other) => (other.contrast < one.contrast ? other : one));
        const on = `${kind || "usual"} slides in ${scheme} colours`;
        check(on, found.length > 40 && worst.contrast >= 4.5, { of: found.length, ...worst });
      }
    }
  },

  async "every slide can be read in the overview, and so can the field for a number"({
    check,
    open,
  }) {
    for (const scheme of ["light", "dark"])
      for (const from of [4, 5]) {
        const page = await open(`/bread/#/${from}`, { media: { "prefers-color-scheme": scheme } });
        const readable = async (what, selector) => {
          const end = performance.now() + 5000;
          let worst;
          do {
            const found = await page.run(texts, selector);
            const behind = await seen(page, ...found.map(({ at }) => at));
            worst = Math.min(...found.map(({ colour }, i) => contrast(colour, behind[i])));
          } while (!(worst > 3 && worst <= 21) && performance.now() < end);
          const on = `${what} from slide ${from} in ${scheme} colours`;
          check(on, worst > 3 && worst <= 21, `a contrast of ${worst}`);
        };
        await press(page, "g");
        await readable("the field", ".jump-to-slide-input");
        await press(page, "Escape");
        await press(page, "o");
        await page.until(() => document.querySelector(".reveal.overview"));
        await readable("the others", ".slides > :not(.present) :is(h1, p:not(.picture))");
      }
  },

  async "a drawing on a slide is saved with the slide"({ check, open }) {
    const page = await open("/castles/#/1");
    await press(page, "w", { shift: true });
    await drag(page, [100, 600], [500, 600]);
    await press(page, "d");
    const slide = await saved(page);
    check("D saves it", /^slide-1-\d{8}-\d{6}\.png$/.test(slide.name), slide.name);
    const scale = slide.width / 1280;
    const at = (x, y) =>
      page.run(colourOf, slide.picture, Math.round(x * scale), Math.round(y * scale));
    const [line, slideItself] = [await at(300, 600), await at(1200, 40)];
    check(
      "the slide is behind the line",
      slideItself[3] === 255 && line.join() !== slideItself.join(),
      { line, slideItself, width: slide.width, height: slide.height },
    );
  },

  async "a place that isn't secure still has a whiteboard"({ check, open }) {
    const page = await open("/castles/", {
      at: address.replace(/localhost|127\.0\.0\.1/, "talks.test"),
    });
    check("this one isn't", !(await page.run(() => isSecureContext)));
    await press(page, "w", { shift: true });
    await drag(page, [100, 600], [500, 600]);
    check("there's a line", await page.run(inked, 300, 600));
    await press(page, "d");
    const { name, width, picture } = await saved(page);
    check(
      "D saves the drawing alone",
      width === 1280 && (await page.run(colourOf, picture, 1200, 40))[3] === 0,
      name,
    );
  },

  async "a deck greets somebody who's new"({ check, open }) {
    const page = await open("/castles/", { greeted: false });
    await page.until(() =>
      document
        .querySelector(".deck-greeting")
        ?.textContent.includes("press ? for all the shortcuts"),
    );
    await press(page, "ArrowRight");
    await page.until(() => !document.querySelector(".deck-greeting"));
    check("a key sends the note away, and goes on", (await page.run(present)) === 2);
    await page.send("Page.reload");
    await page.until(isReady);
    await pause(200);
    check("it only comes once", await page.run(() => !document.querySelector(".deck-greeting")));
  },

  async "a timer runs, and T shows the time"({ check, open }) {
    const page = await open("/castles/#/4");
    const time = () => document.querySelector(".present .deck-timer span").textContent;
    check("it waits", (await page.run(time)) === "2:00");
    await page.click(".present .deck-timer button[value=start]");
    await page.until(
      () => document.querySelector(".present .deck-timer span").textContent === "1:58",
    );
    check("it counts down", true);
    await press(page, "t");
    check(
      "the clock is there",
      await page.run(
        () =>
          !document.querySelector(".deck-clock").hidden &&
          /^\d\d:\d\d$/.test(document.querySelector(".deck-clock").textContent),
      ),
    );
    check("the slide stays", (await page.run(present)) === 4);
  },
};

try {
  await Promise.all(
    Object.entries(tests).map(async ([name, test]) => {
      const pages = [];
      const check = (what, ...found) => tell(`${name}: ${what}`, ...found);
      const open = async (...given) => {
        const page = await openDeck(...given);
        pages.push(page);
        return page;
      };
      try {
        await test({ check, open });
      } catch (error) {
        check("it ends", false, error.stack);
      }
      const problems = pages.flatMap((page) => page.problems);
      check("no problems in the console", problems.length === 0, problems);
    }),
  );
} finally {
  await browser.close();
  server.kill();
}
tell(
  "the licences go along",
  ["reveal", "freehand", "fonts/overpass", "fonts/overpass-mono"].every((name) =>
    readdirSync(join(folder, "site/player")).every((hash) =>
      existsSync(join(folder, "site/player", hash, name, "LICENSE")),
    ),
  ),
);
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
