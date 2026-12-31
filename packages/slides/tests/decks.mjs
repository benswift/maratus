// Test slide decks in Chrome with real mouse and keyboard events. Most of the tests are also run in
// Firefox if it's installed.
//
//     node tests/decks.mjs PROGRAM FOLDER
//
// PROGRAM is the compiled tests/decks.cinch. With it, a site with the decks in
// tests/decks/talks is generated in FOLDER and served.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, relative, resolve } from "node:path";
import { chrome, whichChrome } from "../../../tests/tools/chrome.mjs";
import { firefox, whichFirefox } from "../../../tests/tools/firefox.mjs";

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
// The path tests/decks is relative to this folder.
const cwd = join(import.meta.dirname, "..");
const out = ["--out", join(folder, "site")];
console.log(execFileSync(program, ["build", ...out], { cwd, encoding: "utf8" }).trim());
const server = spawn(program, ["serve", "--port", "0", ...out], { cwd });
process.once("exit", () => server.kill());
const address = await new Promise((done, stop) => {
  let said = "";
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (data) => {
      said += data;
      const found = /http:\/\/[\w.]+:\d+/.exec(said);
      if (found) done(found[0]);
    });
  server.once("exit", () => stop(new Error(`the server has stopped: ${said}`)));
});

const browsers = {
  // Pages can record themselves without a confirmation. `talks.test` is a name for this computer
  // that isn't a secure context, like the address of a laptop in a lecture hall.
  Chrome: await chrome({
    flags: ["--auto-accept-this-tab-capture", "--host-resolver-rules=MAP talks.test 127.0.0.1"],
  }),
  ...(whichFirefox() ? { Firefox: await firefox() } : {}),
};

/**
 * Open a deck in a window with the size of the slides, for a person who has seen this deck before
 * or, without `greeted`, for one who hasn't. Another address and other media are only possible in
 * Chrome.
 */
async function openDeck(browser, path, { at = address, greeted = true, media = {} } = {}) {
  const page = await browser.open(undefined, { width: 1280, height: 720 });
  await page.before((greeted) => {
    Object.defineProperty(navigator, "webdriver", { value: false });
    // In Firefox, this is also run in the empty page of a new window.
    if (greeted && location.host)
      sessionStorage.setItem(`maratus:greeted:${location.pathname}`, "yes");
    globalThis.heard = [];
    document.addEventListener("maratus:slide", ({ detail }) => globalThis.heard.push(detail));
  }, greeted);
  if (page.send) {
    page.saves = mkdtempSync(join(folder, "saved-"));
    await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: page.saves });
    await page.send("Emulation.setEmulatedMedia", {
      features: Object.entries(media).map(([name, value]) => ({ name, value })),
    });
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }
  await page.navigate(at + path);
  await page.until(isReady);
  return page;
}

/** Move the mouse from one position to another with the button pressed. */
async function drag(page, [x, y], [toX, toY]) {
  await page.mouse("down", x, y);
  for (let i = 1; i <= 12; i++)
    await page.mouse("move", x + ((toX - x) * i) / 12, y + ((toY - y) * i) / 12);
  await page.mouse("up", toX, toY);
}

// Functions that are run in the page

const isReady = () => document.querySelector(".reveal.ready") && globalThis.heard?.length > 0;
/** Whether there is ink at a position in the window. */
const inked = (x, y) => {
  const canvas = document.querySelector(".deck-board canvas");
  return canvas.getContext("2d").getImageData(x, y, 1, 1).data[3] > 200;
};
const present = () =>
  [...document.querySelectorAll(".slides > section")].findIndex((one) => one.matches(".present")) +
  1;
const isAt = (wanted) => location.hash === `#/${wanted}`;

/**
 * The picture that was saved from a page. In Chrome, a file only has the final name once it's
 * complete, and a picture is encoded while there's nothing else to do, so it can take a while.
 */
async function saved({ saves }) {
  const end = performance.now() + 20_000;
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
/** The colour at a position in a saved picture. */
const colourOf = async (picture, x, y) => {
  const image = new Image();
  image.src = `data:image/png;base64,${picture}`;
  await image.decode();
  const sheet = new OffscreenCanvas(image.width, image.height).getContext("2d");
  sheet.drawImage(image, 0, 0);
  return [...sheet.getImageData(x, y, 1, 1).data];
};

/** For each of these selectors, the position of the text of the first match on a slide. */
const boxes = (selectors) =>
  selectors.map((selector) => {
    const range = document.createRange();
    const one = document.querySelector(".present").querySelector(selector);
    if (one.matches("[style], .deck-timer")) range.selectNode(one);
    else range.selectNodeContents(one);
    const { left, top, right, bottom } = range.getBoundingClientRect();
    return { left, top, right, bottom };
  });

/** The colour of each text in the window, and a position next to it on the same slide. */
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

/**
 * Each text in a deck, with the text colour and the background colour. This class is added to all
 * slides first.
 */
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

/** The colours at these positions in the window. */
async function seen(page, ...places) {
  const picture = await page.picture();
  return Promise.all(places.map((place) => page.run(colourOf, picture, ...place)));
}

/**
 * The result of `look` once it's right, or after 5 seconds. A picture of the window can be older
 * than the last change of the page.
 */
async function settled(look, isRight) {
  const end = performance.now() + 5000;
  for (;;) {
    const found = await look();
    if (isRight(found) || performance.now() > end) return found;
  }
}

/** The contrast ratio of two colours, from 1 to 21, as defined in the accessibility guidelines */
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

const everywhere = {
  async "navigating with keys changes the address"({ check, open }) {
    const page = await open("/castles/");
    check(
      "four of the five slides are in the deck",
      (await page.run(() => heard[0].total)) === 4,
      await page.run(() => heard),
    );
    await page.press("ArrowRight");
    await page.until(isAt, { given: [2] });
    await page.press("ArrowRight");
    await page.until(isAt, { given: [3] });
    await page.press("ArrowLeft");
    await page.until(isAt, { given: [2] });
    check(
      "an event is sent for each slide",
      (await page.run(() => heard.map(({ index, title }) => `${index} ${title}`).join())) ===
        "1 A castle,2 The tower,3 The tower,2 The tower",
      await page.run(() => heard),
    );
    await page.run(() => document.querySelector("a[href='#/start']").click());
    await page.until(() => document.querySelector("#start.present"));
    check("a slide is opened with a link to its ID", true);
    const long = await open("/castles/?long");
    check(
      "slides with `_if` are included if the name is in the address",
      (await long.run(() => heard[0].total)) === 5,
    );
  },

  async "the layout of a slide depends on the content"({ check, open }) {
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
      "a picture without other content fills the slide",
      picture.x === 0 && picture.y === 0 && picture.width === 1280 && picture.height === 720,
      picture,
    );
    await page.press("ArrowRight");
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
      "a sentence without other content is large, and in the middle",
      sentence.size > 60 && Math.abs(sentence.middle - 360) < 2,
      sentence,
    );
    await page.press("ArrowRight");
    await page.until(isAt, { given: [4] });
    const loaded = () =>
      performance.getEntriesByType("resource").some(({ name }) => name.endsWith("%27s%20plan.svg"));
    await page.until(loaded);
    const isBlue = ([colour]) => colour.join() === "29,111,214,255";
    const behind = await settled(() => seen(page, [1200, 100]), isBlue);
    check("a background fills the slide", isBlue(behind), behind);
  },

  async "all slides have the same columns"({ check, open }) {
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
      "texts have the same indentation",
      [note, item].every(({ left }) => near(left, text.left)) && text.left > 200,
      { text, note, item },
    );
    check("the title of a callout is beside its text", near(label.top, note.top), { label, note });
    const heights = await page.run(() =>
      ["p", "li"].map(
        (one) => document.querySelector(`.present ${one}`).getBoundingClientRect().height,
      ),
    );
    check("a line with a bullet has the same height as any other", near(...heights), heights);

    await page.press("ArrowRight");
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
      "elements with a fixed position are positioned on the whole slide",
      near(credit.right, 1270) && near(credit.bottom, 714),
      credit,
    );

    await page.press("ArrowRight");
    await page.until(isAt, { given: [3] });
    const [timer, numbers] = await page.run(boxes, [".deck-timer", ".deck-timer span"]);
    check(
      "a timer is in the corner, and the digits are aligned with the margin",
      near(timer.right, 1280) && near(timer.bottom, 720) && near(numbers.right, 1216),
      { timer, numbers },
    );
  },

  async "the theme includes fonts, and any rule of a site has precedence"({ check, open }) {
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
    check("there are no ligatures in code", Math.abs(letters[0] - letters[1]) < 0.01, {
      letters,
    });
    const colours = await page.run(() => {
      const style = document.createElement("style");
      style.textContent = ":root { --quiet: rgb(4, 5, 6) } h2 { color: rgb(1, 2, 3) }";
      document.head.prepend(style);
      return ["h2", "th"].map((one) => getComputedStyle(document.querySelector(one)).color);
    });
    check(
      "regardless of the specificity and the order",
      colours.join() === "rgb(1, 2, 3),rgb(4, 5, 6)",
      colours,
    );
  },

  async "the speaker notes are in a separate window"({ check, open }) {
    const page = await open("/castles/");
    await page.press("s");
    // The same name refers to the same window again.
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
    await page.press("ArrowRight");
    await page.until(say, { given: [""] });
    check("they follow the slides", true);
  },

  async "drawing with a mouse"({ check, open }) {
    const page = await open("/castles/#/2");
    await page.press("w");
    await drag(page, [900, 300], [1270, 300]);
    await page.until(inked, { given: [1000, 300] });
    check("there's a line", true);
    await drag(page, [900, 400], [1270, 400]);
    await page.until(inked, { given: [1000, 400] });
    await page.press("z");
    await page.until(
      (x, y) =>
        !document.querySelector(".deck-board canvas").getContext("2d").getImageData(x, y, 1, 1)
          .data[3],
      { given: [1000, 400] },
    );
    check("Z undoes the last line", await page.run(inked, 1000, 300));
    check("the slide is unchanged", (await page.run(present)) === 2);
    await page.press("Escape");
    await page.press("ArrowRight");
    await page.until(isAt, { given: [3] });
    check("afterwards, keys change the slide again", true);
  },

  async "G, O and ? find a slide or a key"({ check, open }) {
    const page = await open("/castles/#/1");
    await page.press("g");
    await page.until(() => document.activeElement.matches(".jump-to-slide-input"));
    await page.type("4");
    await page.press("Enter");
    await page.until(isAt, { given: [4] });
    check("G opens a slide by number", true);
    await page.press("o");
    await page.until(() => document.querySelector(".reveal.overview"));
    await page.press("ArrowLeft");
    await page.press("Enter");
    await page.until(() => !document.querySelector(".reveal.overview"));
    check("in the overview, a key selects the previous slide", (await page.run(present)) === 3);
    await page.press("?", { shift: true });
    await page.until(() => document.querySelector(".r-overlay-help"));
    const keys = await page.run(() => document.querySelector(".r-overlay-help").textContent);
    const wanted = ["Whiteboard", "Draw on the slide", "Clock", "Speaker notes view"];
    check(
      "? lists the keys, including those of Maratus",
      wanted.every((one) => keys.includes(one)),
      keys,
    );
    await page.press("Escape");
    await page.until(() => !document.querySelector(".r-overlay-help"));
    check("and Escape closes the list", true);
  },

  async "a new visitor sees the note about the keys"({ check, open }) {
    const page = await open("/castles/", { greeted: false });
    await page.until(() =>
      document
        .querySelector(".deck-greeting")
        ?.textContent.includes("press ? for all the shortcuts"),
    );
    await page.press("ArrowRight");
    await page.until(() => !document.querySelector(".deck-greeting"));
    check(
      "after a key, the note is closed, and the slide changes as usual",
      (await page.run(present)) === 2,
    );
    await page.run(() => {
      globalThis.heard = undefined;
      location.reload();
    });
    await page.until(isReady);
    await pause(200);
    check(
      "the note is only displayed once",
      await page.run(() => !document.querySelector(".deck-greeting")),
    );
  },

  async "a timer is running, and T displays the clock"({ check, open }) {
    const page = await open("/castles/#/4");
    const time = () => document.querySelector(".present .deck-timer span").textContent;
    check("it waits", (await page.run(time)) === "2:00");
    await page.click(".present .deck-timer button[value=start]");
    await page.until(() => {
      const shown = document.querySelector(".present .deck-timer span").textContent;
      const [minutes, seconds] = shown.split(":").map(Number);
      return 60 * minutes + seconds <= 118;
    });
    check("it counts down", true);
    await page.press("t");
    check(
      "the clock is there",
      await page.run(
        () =>
          !document.querySelector(".deck-clock").hidden &&
          /^\d\d:\d\d$/.test(document.querySelector(".deck-clock").textContent),
      ),
    );
    check("the slide is unchanged", (await page.run(present)) === 4);
  },
};

/**
 * Tests that require another colour scheme, another address, or access to files that are saved from
 * the page
 */
const onlyInChrome = {
  async "the contrast between a drawn line and the background is high enough"({ check, open }) {
    const light = { "prefers-color-scheme": "light" };
    const dark = { "prefers-color-scheme": "dark" };
    for (const media of [light, dark, { ...dark, "forced-colors": "active" }]) {
      const page = await open("/bread/#/3", { media });
      for (const surface of ["board", "slide"]) {
        await (surface === "slide" ? page.press("W", { shift: true }) : page.press("w"));
        await drag(page, [100, 600], [500, 600]);
        const line = async () => contrast(...(await seen(page, [300, 600], [300, 560])));
        const found = await settled(line, (one) => one > 7);
        const on = `on the ${surface} with ${Object.values(media).join(" and ")}`;
        check(on, found > 7, `a contrast of ${found}`);
      }
    }
  },

  async "the contrast of all types of text is high enough on all types of slides"({ check, open }) {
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

  async "an impact slide and one with a darker picture have light text"({ check, open }) {
    const grounds = [];
    for (const scheme of ["light", "dark"]) {
      const page = await open("/castles/#/1", { media: { "prefers-color-scheme": scheme } });
      for (const kind of ["", "dark", "impact"]) {
        const all = await page.run(written, kind);
        const [{ colour }] = await page.run(texts, ".present h1");
        const on = `${kind || "usual"} slides in ${scheme} colours`;
        const found = contrast(colour, [0, 0, 0]);
        check(`a darker picture on ${on}`, found > 12, `a contrast of ${found} with black`);
        if (kind === "impact") grounds.push(all.map(({ colours }) => colours[0].join()).join(" "));
      }
    }
    check("impact slides are the same in both", grounds[0] === grounds[1], grounds);
  },

  async "the contrast is high enough in the overview, in the notes and in the field for a number"({
    check,
    open,
  }) {
    for (const scheme of ["light", "dark"]) {
      const media = { "prefers-color-scheme": scheme };
      const readable = async (page, what, selector) => {
        const isRight = (contrast) => contrast > 3 && contrast <= 21;
        const worst = await settled(async () => {
          const found = await page.run(texts, selector);
          const behind = await seen(page, ...found.map(({ at }) => at));
          return Math.min(...found.map(({ colour }, i) => contrast(colour, behind[i])));
        }, isRight);
        check(`${what} in ${scheme} colours`, isRight(worst), `a contrast of ${worst}`);
      };
      const notes = await open("/castles/?showNotes=true#/1", { media });
      await readable(notes, "the notes", ".speaker-notes p");
      for (const from of [4, 5]) {
        const page = await open(`/bread/#/${from}`, { media });
        await page.press("g");
        await readable(page, `the field on slide ${from}`, ".jump-to-slide-input");
        await page.press("Escape");
        await page.press("o");
        await page.until(() => document.querySelector(".reveal.overview"));
        const others = ".slides > :not(.present) :is(h1, p:not(.picture))";
        await readable(page, `the others from slide ${from}`, others);
      }
    }
  },

  async "a line can be continued outside of the window, and D saves the board"({ check, open }) {
    const page = await open("/castles/#/2");
    await page.press("w");
    await drag(page, [900, 300], [1270, 300]);
    await page.mouse("down", 1000, 400);
    await page.mouse("move", 1500, 400);
    await page.mouse("up", 1500, 400);
    await page.mouse("move", 700, 500);
    await pause(100);
    check("a line can be continued outside of the window", await page.run(inked, 1200, 400));
    check(
      "and ends there",
      !(await page.run(inked, 1000, 480)) && !(await page.run(inked, 720, 500)),
    );
    await page.press("d");
    const board = await saved(page);
    check(
      "D saves the board",
      board.width === 1280 &&
        board.height === 720 &&
        /^whiteboard-\d{8}-\d{6}\.png$/.test(board.name),
      board.name,
    );
    check(
      "with the background colour",
      (await page.run(colourOf, board.picture, 20, 20))[3] === 255 &&
        (await page.run(colourOf, board.picture, 1000, 300))[0] < 60,
    );
  },

  async "a drawing on a slide is saved with the slide"({ check, open }) {
    const page = await open("/castles/#/1");
    await page.press("W", { shift: true });
    await drag(page, [100, 600], [500, 600]);
    await page.press("d");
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

  async "the whiteboard is also available without a secure context"({ check, open }) {
    const page = await open("/castles/", {
      at: address.replace(/localhost|127\.0\.0\.1/, "talks.test"),
    });
    check("this context isn't secure", !(await page.run(() => isSecureContext)));
    await page.press("W", { shift: true });
    await drag(page, [100, 600], [500, 600]);
    check("there's a line", await page.run(inked, 300, 600));
    await page.press("d");
    const { name, width, picture } = await saved(page);
    check(
      "D saves only the drawing",
      width === 1280 && (await page.run(colourOf, picture, 1200, 40))[3] === 0,
      name,
    );
  },
};

async function run(where, name, test) {
  const pages = [];
  const check = (what, ...found) => tell(`${where}, ${name}: ${what}`, ...found);
  const open = async (...given) => {
    const page = await openDeck(browsers[where], ...given);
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
  await Promise.all(pages.map((page) => page.close()));
}

try {
  const tests = { Chrome: { ...everywhere, ...onlyInChrome }, Firefox: everywhere };
  // The number of tests that run in parallel. Each page in Firefox is a separate process.
  const lanes =
    availableParallelism() < 12 ? { Chrome: 2, Firefox: 1 } : { Chrome: 24, Firefox: 4 };
  await Promise.all(
    Object.keys(browsers).flatMap((where) => {
      const left = Object.entries(tests[where]);
      return Array.from({ length: lanes[where] }, async () => {
        for (let one; (one = left.shift());) await run(where, ...one);
      });
    }),
  );
} finally {
  await Promise.all(Object.values(browsers).map((one) => one.close()));
  server.kill();
}
const filesIn = (place) =>
  readdirSync(place, { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile() && !/\.(md|d\.ts)$/.test(one.name))
    .map((one) => join(one.parentPath, one.name));
const [version] = readdirSync(join(folder, "site/player"));
const [source, inSite] = [join(cwd, "client/player"), join(folder, "site/player", version)];
const wanted = filesIn(source).map((file) => relative(source, file));
const different = wanted.filter((name) => {
  const file = join(inSite, name);
  return !existsSync(file) || !readFileSync(file).equals(readFileSync(join(source, name)));
});
tell(
  "all files of client/player are part of the site, including fonts and licences",
  wanted.length > 20 && filesIn(inSite).length === wanted.length && different.length === 0,
  different,
);
// Each deck is part of a site, but the colours are defined separately for slides and pages.
const coloursIn = (file) =>
  new Map(
    readFileSync(join(cwd, file), "utf8")
      .matchAll(
        /^ +(--[a-z]+): (light-dark\(oklch.*\));$|^ +:?(?:is\()?(\.hl-.*?)\)? \{\s+color: (.*);$/gm,
      )
      .map(([, name, value, code, colour]) => [name ?? code, value ?? colour]),
  );
const [ofPages, ofSlides] = ["../../client/theme.css", "client/player/look.css"].map(coloursIn);
const others = [...ofSlides].filter(([name, colour]) => ofPages.get(name) !== colour);
tell("the colours of slides and pages are the same", ofSlides.size === 19 && others.length === 0, [
  ofSlides.size,
  ...others,
]);
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
