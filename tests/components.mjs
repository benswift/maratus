// Test the components of `maratus/ui` in Chrome, and in Firefox if it's installed: combo boxes,
// dialogs and menus. Each test has a page of its own.
//
//     node tests/components.mjs PROGRAM [NAME]...
//
// PROGRAM is the compiled tests/programs/components.cinch, and NAME is the name of a test below.
import { chrome, whichChrome } from "./tools/chrome.mjs";
import { firefox, whichFirefox } from "./tools/firefox.mjs";
import { wait } from "./tools/page.mjs";
import { start } from "./tools/server.mjs";

const [program, ...names] = process.argv.slice(2);
if (!whichChrome()) {
  console.log("There's no Chrome here. Set CHROME to one");
  process.exit(77);
}
let failed = 0;

const connected = () => document.documentElement.dataset.live === "connected";
/** There's a response to every event. */
const isIdle = () => !line.asked.length;

/** The options for this search have arrived. */
const isFound = (words) => document.querySelector("[name='reader.words']").defaultValue === words && !line.asked.length;

/** A combo box as it's displayed, and the chosen option on the server */
const state = (id) => {
  const select = document.getElementById(id), box = select.closest("combo-box"), text = box.querySelector("[role=combobox]");
  const list = box.querySelector("[role=listbox]"), items = [...list.children];
  const theirs = new DOMParser().parseFromString(line.html, "text/html").getElementById(id);
  return {
    text: text.value, value: select.value, theirs: theirs.value, words: box.querySelector("[type=search]")?.value,
    isOpen: list.parentElement.matches(":popover-open") && text.ariaExpanded === "true",
    marked: items.find((one) => one.ariaSelected === "true")?.textContent ?? null,
    isNamed: (text.getAttribute("aria-activedescendant") ?? "") === (items.find((one) => one.ariaSelected === "true")?.id ?? ""),
    count: items.length, first: items[0]?.textContent, note: list.nextElementSibling.textContent,
    isFocused: document.activeElement === text, asked: line.asked.length,
  };
};
/** The text field for a select field */
const textOf = (id) => `#${id} ~ [phx-update="ignore"] [role=combobox]`;
const reader = textOf("f-reader"), language = textOf("f-language");

const tests = {
  async "typing and Enter"({ page, now, same }) {
    await page.run(() => {
      window.answers = 0;
      line.hear = (data, pass) => {
        if (data.includes('"answer"')) window.answers++;
        pass();
      };
    });
    await page.click(reader);
    same("the list is open, with the first options and none of them marked", await now(), { isOpen: true, marked: null, count: 51, first: "Choose one", note: "Only the first 50 are listed.", isFocused: true });
    await page.type("zoë moa");
    await page.until(() => document.querySelector("#f-reader").options.length === 2);
    same("the options were searched on the server", await now(), { isOpen: true, count: 1, marked: "Zoë Moana", note: "", value: "", isNamed: true });
    await page.until(isIdle);
    const before = await page.run(() => window.answers);
    await page.press("Enter");
    same("the option is chosen with Enter", await now(), { isOpen: false, text: "Zoë Moana", marked: null, isFocused: true, words: "" });
    await page.until(isIdle);
    await wait(300);
    same("also on the server", { ...(await now()), more: (await page.run(() => window.answers)) - before }, { value: "593", theirs: "593", asked: 0, more: 1 });
    await page.press("ArrowDown");
    same("it's at the top of the list and marked when the list is opened again", await now(), { isOpen: true, first: "Zoë Moana", marked: "Zoë Moana", count: 51 });
    await page.press("Escape");
  },

  async "an option that's marked before the response"({ page, now, same }) {
    await page.click(reader);
    await page.run(() => line.hold(true));
    await page.type("an");
    for (let at = 0; at < 4; at++) await page.press("ArrowDown");
    same("it can be marked in the filtered list", await now(), { marked: "Ada Rahman", count: 28 });
    await wait(200);
    await page.run(() => line.hold(false));
    await page.until(isFound, { given: ["an"] });
    same("it's still marked in the list with all results", await now(), { marked: "Ada Rahman", count: 50, isNamed: true });
    await page.press("Enter");
    await page.until(isIdle);
    same("and chosen with Enter", await now(), { text: "Ada Rahman", value: "18", theirs: "18" });
  },

  async "arrow keys"({ page, now, same }) {
    await page.run((reader) => document.querySelector(reader).focus(), reader);
    same("the list isn't opened by the focus", await now(), { isOpen: false, isFocused: true });
    await page.press("ArrowDown");
    same("Down opens it and marks the first option", await now(), { isOpen: true, marked: "Choose one" });
    await page.press("ArrowDown");
    await page.press("ArrowDown");
    same("Down marks the next one", await now(), { marked: "Ada Baptiste", isNamed: true });
    await page.press("ArrowUp");
    same("Up marks the previous one", await now(), { marked: "Ada Abbott" });
    await page.press("ArrowUp");
    await page.press("ArrowUp");
    same("after the first one, it's the last one", await now(), { marked: "Bashir Jónsdóttir" });
    const isVisible = await page.run((reader) => {
      const item = document.querySelector(reader).parentElement.querySelector('[aria-selected="true"]').getBoundingClientRect();
      const panel = document.querySelector(reader).nextElementSibling.firstChild.getBoundingClientRect();
      return item.top > panel.top - 1 && item.bottom < panel.bottom + 1;
    }, reader);
    same("which is scrolled into view", { isVisible }, { isVisible: true });
    await page.press("Enter");
    await page.until(isIdle);
    same("and chosen with Enter", await now(), { isOpen: false, text: "Bashir Jónsdóttir", value: "50", theirs: "50" });
  },

  async "leaving the field"({ page, now, same }) {
    await page.click(reader);
    await page.type("bash");
    await page.until(() => document.querySelector("#f-reader").options.length === 21);
    await page.press("Tab");
    await page.until(isIdle);
    same("the marked option is chosen with Tab", await now(), { isOpen: false, text: "Bashir Abbott", theirs: "41", isFocused: false });
    const focus = await page.run((language) => document.activeElement === document.querySelector(language), language);
    same("and the focus is in the next field", { focus }, { focus: true });
    await page.click(reader);
    await page.type("giulia");
    await page.click("h1");
    await page.until((reader) => document.querySelector(reader).value !== "giulia", { given: [reader] });
    await page.until(isFound, { given: [""] });
    same("a text is replaced when somebody clicks elsewhere", await now(), { isOpen: false, text: "Bashir Abbott", theirs: "41", words: "", asked: 0 });
    await page.click(reader);
    await page.type("bashir kaur");
    await page.click("h1");
    await page.until(() => document.querySelector("#f-reader").value !== "41");
    await page.until(isIdle);
    same("unless it's the name of an option", await now(), { text: "Bashir Kaur", theirs: "51" });
    await page.click(reader);
    await page.press("Backspace");
    same("without a text, no option is marked", await now(), { isOpen: true, marked: null, text: "" });
    await page.press("Tab");
    same("a field that is required isn't emptied", await now(), { text: "Bashir Kaur", value: "51" });
  },

  async "a field that can be empty"({ page, now, same }) {
    const at = "f-language";
    same("the empty option is displayed in the field", { placeholder: await page.run((one) => document.querySelector(one).placeholder, language) }, { placeholder: "None" });
    await page.click(language);
    await page.type("maori");
    same("options are found without their accents, in the browser", await now(at), { count: 1, marked: "Māori", asked: 0 });
    await page.press("Enter");
    await page.until(isIdle);
    same("and chosen", await now(at), { text: "Māori", theirs: "mi" });
    await page.click(language);
    await page.press("Backspace");
    same("without a text, the empty option is marked", await now(at), { marked: "None", isOpen: true });
    await page.press("Tab");
    await page.until(isIdle);
    same("and chosen when somebody leaves", await now(at), { text: "", value: "", theirs: "" });
    await page.click(language);
    await page.type("klingon");
    same("nothing may be found", await now(at), { count: 0, note: "Nothing found", marked: null, isOpen: true });
    await page.press("Enter");
    same("then Enter has no effect", await now(at), { isOpen: true, text: "klingon", asked: 0 });
    await page.press("Escape");
    same("the previous text is displayed after Escape", await now(at), { isOpen: false, text: "", isFocused: true });
  },

  async "the mouse"({ page, now, same }) {
    await page.click(reader);
    await page.click(reader);
    same("the list is closed after another click on the field", await now(), { isOpen: false, isFocused: true });
    await page.click(reader);
    await page.click('#f-reader ~ [phx-update="ignore"] li:nth-child(3)');
    await page.until(isIdle);
    same("an option is chosen with a click, and the focus stays in the field", await now(), { isOpen: false, text: "Ada Baptiste", theirs: "2", isFocused: true });
    await page.click("h1");
    await page.click('label[for="f-reader"]');
    same("a click on the label moves the focus to the field", await now(), { isFocused: true, isOpen: false });
  },

  async "a slow connection"({ page, now, same }) {
    await page.click(reader);
    await page.run(() => line.hold(true));
    await page.type("anouk kau");
    same("the options are filtered in the browser at first", await now(), { count: 1, marked: "Anouk Kaur" });
    await page.press("Backspace");
    await page.type("zz");
    same("without any, the list says so", await now(), { count: 0, note: "Searching…", marked: null });
    await page.run((reader) => document.querySelector(reader).select(), reader);
    await page.type("rosa qui");
    same("there's no option yet", await now(), { count: 0, note: "Searching…" });
    await page.press("Enter");
    same("the text stays there after Enter", await now(), { isOpen: true, text: "rosa qui", value: "" });
    await wait(200);
    await page.run(() => line.hold(false));
    await page.until(() => document.querySelector("#f-reader").value !== "");
    await page.until(isIdle);
    same("the first option is chosen when the response has arrived", await now(), { isOpen: false, text: "Rosa Quispe", theirs: "437" });
    await page.click(reader);
    await page.run(() => line.hold(true));
    await page.type("sefa tj");
    await page.press("Tab");
    same("the same applies after Tab", await now(), { isOpen: false, text: "sefa tj", isFocused: false, value: "437" });
    await wait(200);
    await page.run(() => line.hold(false));
    await page.until(() => document.querySelector("#f-reader").value !== "437");
    await page.until(isIdle);
    same("without moving the focus back", await now(), { text: "Sefa Tjapaltjarri", theirs: "460", isFocused: false, isOpen: false });
    await page.click(reader);
    await page.run(() => line.hold(true));
    await page.type("qqq");
    await page.press("Tab");
    await wait(200);
    await page.run(() => line.hold(false));
    await page.until((reader) => document.querySelector(reader).value !== "qqq", { given: [reader] });
    same("if nothing is found, the previous option stays", await now(), { text: "Sefa Tjapaltjarri", value: "460" });
  },

  async "changes by others"({ page, browser, address, now, same }) {
    const other = await browser.open(address);
    await other.until(connected);
    await page.click(reader);
    await page.type("an");
    await page.until(isFound, { given: ["an"] });
    for (let at = 0; at < 4; at++) await page.press("ArrowDown");
    const before = await now();
    const scroll = () => page.run((reader) => {
      const panel = document.querySelector(reader).nextElementSibling.firstChild;
      panel.scrollTop = 400;
      window.first ??= panel.querySelector("li");
      return panel.scrollTop;
    }, reader);
    const top = await scroll();
    await other.click("[commandfor=add]");
    await other.type("Carpentaria");
    await other.press("Enter");
    await page.until(() => document.querySelector("tbody").textContent.includes("Carpentaria"));
    same("the open list stays the same", await now(), before);
    const after = await page.run((reader) => {
      const panel = document.querySelector(reader).nextElementSibling.firstChild;
      return { top: panel.scrollTop, isSame: panel.querySelector("li") === window.first };
    }, reader);
    same("and at the same position", after, { top, isSame: true });
    await other.until(() => !document.querySelector("dialog").open);
    same("the other dialog was closed after its form, and its field is empty", { title: await other.run(() => document.querySelector("#add-title").value) }, { title: "" });
    await other.close();
  },

  async "a new connection"({ page, now, same }) {
    await page.click(reader);
    await page.type("wei grü");
    await page.until(() => document.querySelector("#f-reader").options.length === 2);
    await page.press("Enter");
    await page.until(isIdle);
    same("an option is chosen", await now(), { text: "Wei Grünwald", theirs: "527" });
    await page.run(() => { line.cut(); });
    await page.until(() => document.documentElement.dataset.live === "disconnected");
    await page.run(() => { line.mend(); });
    await page.until(connected);
    await page.until(isIdle);
    await page.until((reader) => document.querySelector(reader).value === "Wei Grünwald", { given: [reader] });
    same("it's chosen again after the connection was lost", await now(), { text: "Wei Grünwald", value: "527", theirs: "527" });
  },

  async "a value that wasn't found"({ page, now, same }) {
    await page.run(() => {
      const select = document.querySelector("#f-reader"), option = new Option("Somebody", "9999", true, true);
      select.append(option);
      document.querySelector("[name='reader.label']").value = "Somebody";
      select.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.until(isIdle);
    same("it isn't accepted by the server", await now(), { theirs: "", value: "", text: "" });
  },

  async "a field that is required"({ page, now, same }) {
    await page.click("#lend .main");
    await wait(100);
    const told = await page.run((reader) => document.querySelector(reader).validationMessage, reader);
    same("the browser's message is at the text", { ...(await now()), isTold: told.length > 5 }, { isFocused: true, isTold: true, asked: 0, isOpen: false });
    await page.type("ada abb");
    same("and it's removed when somebody types", { told: await page.run((reader) => document.querySelector(reader).validationMessage, reader) }, { told: "" });
    await page.until(() => document.querySelector("#f-reader").options.length === 2);
    await page.press("Enter");
    await page.press("Enter");
    await page.until(() => document.querySelector(".notice")?.textContent === "Lent to Ada Abbott.");
    same("after a choice, the form is sent with Enter", await now(), { text: "Ada Abbott", theirs: "1" });
  },

  async "an error on the server"({ page, now, same }) {
    await page.run(() => document.querySelector("#lend").dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })));
    await page.until(() => document.querySelector(".problems"));
    const text = await page.run((reader) => {
      const one = document.querySelector(reader);
      return { invalid: one.ariaInvalid, by: one.getAttribute("aria-describedby"), name: one.ariaLabel, needed: one.ariaRequired };
    }, reader);
    same("the field refers to the message", text, { invalid: "true", by: "f-reader-help f-reader-problem", name: "Reader required", needed: "true" });
    await page.click(".problems a");
    same("the link at the top leads to the text", await now(), { isFocused: true });
  },

  async "an input method"({ page, now, same }) {
    await page.click(reader);
    await page.type("ada");
    const keep = await now();
    await page.run((reader) => {
      for (const key of ["Enter", "ArrowDown", "Escape"])
        document.querySelector(reader).dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, cancelable: true }));
    }, reader);
    same("keys for choosing a suggestion have no effect on the list", await now(), { isOpen: true, text: "ada", marked: keep.marked, value: "" });
  },

  async "a touchscreen"({ page, now, same }) {
    // There's only a command for touch events in Chrome.
    if (!page.send) return;
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    /** Touch the middle of an element, and move the finger up or down by some pixels. */
    const touch = async (selector, by = 0) => {
      const at = await page.run((selector) => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      }, selector);
      const send = (type, ...touchPoints) => page.send("Input.dispatchTouchEvent", { type, touchPoints });
      await send("touchStart", at);
      for (let step = 1; by && step <= 10; step++) await send("touchMove", { x: at.x, y: at.y + (by * step) / 10 });
      await send("touchEnd");
    };
    const list = `${reader} + div [role=listbox]`, isExpanded = (reader) => document.querySelector(reader).ariaExpanded === "true";
    await touch(reader);
    await page.until(isExpanded, { given: [reader] });
    same("the list is opened with a tap", await now(), { isOpen: true, count: 51, isFocused: true });
    await touch(list, -150);
    await page.until((list) => document.querySelector(list).scrollTop > 50, { given: [list] });
    same("and scrolled with a finger, and nothing is chosen", await now(), { isOpen: true, value: "", isFocused: true });
    await page.type("zoë moa");
    await page.until(isFound, { given: ["zoë moa"] });
    await touch(`${list} li`);
    await page.until((reader) => document.querySelector(reader).value === "Zoë Moana", { given: [reader] });
    same("an option is chosen with a tap", await now(), { isOpen: false, value: "593", isFocused: true });
    await touch(reader);
    await page.until(isExpanded, { given: [reader] });
    await touch("h1");
    await page.until((reader) => document.querySelector(reader).ariaExpanded === "false", { given: [reader] });
    same("and the list is closed with a tap beside it", await now(), { isOpen: false, text: "Zoë Moana", value: "593", isFocused: false });
    await page.until(isIdle);
  },

  async "a combo box in a dialog"({ page, same }) {
    const field = textOf("add-language");
    const now = () => page.run((field) => ({
      isOpen: document.querySelector(field).ariaExpanded === "true", text: document.querySelector(field).value,
      dialog: document.querySelector("#add").open, isFocused: document.activeElement === document.querySelector(field),
    }), field);
    await page.click("[commandfor=add]");
    await page.click(field);
    await page.type("fr");
    same("the list is open", await now(), { isOpen: true, dialog: true, isFocused: true });
    const isOnTop = await page.run((field) => {
      const item = document.querySelector(field).nextElementSibling.querySelector("li"), { x, y, width, height } = item.getBoundingClientRect();
      return item.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }, field);
    same("in front of the dialog", { isOnTop }, { isOnTop: true });
    await page.press("Escape");
    await wait(150);
    same("only the list is closed with Escape", await now(), { isOpen: false, text: "English", dialog: true, isFocused: true });
    await page.press("Escape");
    await wait(150);
    same("and then the dialog", await now(), { dialog: false });
  },

  async "without scripts"({ browser, address, same }) {
    const page = await browser.open(`${address}&scripts=no`);
    const seen = await page.run(() => {
      const select = document.querySelector("#f-reader"), style = getComputedStyle(select);
      return { opacity: style.opacity, count: select.options.length, last: [...select.options].at(-1).label, words: getComputedStyle(document.querySelector("[name='reader.words']")).display };
    });
    same("there's an ordinary select field", seen, { opacity: "1", count: 52, last: "Only the first 50 are listed.", words: "none" });
    await page.run(() => {
      document.querySelector("#f-reader").value = "41";
      document.querySelector("#lend").submit();
    });
    await page.until(() => document.querySelector(".notice")?.textContent === "Lent to Bashir Abbott.");
    same("and its value is accepted", {}, {});
    await page.close();
  },

  async "a page that isn't live"({ browser, address, same }) {
    const plain = new URL("/plain", address).href, page = await browser.open(plain);
    const now = (id = "f-language") => page.run((id) => {
      const select = document.getElementById(id), text = select.closest("combo-box").querySelector("[role=combobox]");
      return { text: text.value, value: select.value, label: select.value && select.selectedOptions[0].label, isDisabled: text.disabled, isFocused: document.activeElement === text };
    }, id);
    await page.click(language);
    await page.type("fre");
    await page.press("Enter");
    same("an option is chosen", await now(), { text: "French", value: "fr" });
    await page.click("[type=reset]");
    await page.until((language) => !document.querySelector(language).value, { given: [language] });
    same("the text is removed by the button for a reset", await now(), { text: "", value: "" });
    same("a field that is disabled can't be used", await now("f-dialect"), { text: "Any", isDisabled: true });
    await page.click(language);
    await page.type("swe");
    await page.press("Enter");
    await page.press("Enter");
    await wait(100);
    same("the form isn't sent without the required value", await now("f-level"), { isFocused: true });
    await page.type("adv");
    await page.press("Tab");
    same("it's chosen", await now("f-level"), { text: "Advanced", value: "b" });
    await page.run(() => { location.reload(); });
    // Only the first condition is false on the old page.
    await page.until(() => performance.getEntriesByType("navigation")[0].type === "reload" && document.readyState === "complete" && document.querySelector("[role=combobox]"));
    await wait(100);
    const { text, label } = await now();
    same("after a reload, the text is the option that was restored by the browser", { text }, { text: label });
    await page.click(language);
    await page.type("dan");
    await page.press("Enter");
    await page.click(textOf("f-level"));
    await page.type("beg");
    await page.press("Enter");
    await page.press("Enter");
    await page.until(() => location.search === "?language=da&level=a" && document.querySelector("[role=combobox]"));
    same("the form is sent with the values", await now(), { text: "Danish", value: "da" });
    await page.close();
  },

  async "leaving a field with phx-blur"({ page, same }) {
    const left = () => page.run(() => document.querySelector(".facts div:last-child dd").textContent);
    await page.click(reader);
    await page.press("Tab");
    await page.type("ger");
    await wait(300);
    same("there's no event while somebody is in the field", { left: await left() }, { left: "" });
    await page.press("Tab");
    await page.until(() => document.querySelector(".facts div:last-child dd").textContent);
    await page.until(isIdle);
    same("there's one with its name afterwards", { left: await left(), value: await page.run(() => document.querySelector("#f-language").value) }, { left: "language", value: "de" });
  },

  async "dialogs and menus"({ page, same }) {
    const isOpen = () => page.run(() => ({ dialog: document.querySelector("#add").open, menu: document.querySelector("#more").matches(":popover-open") }));
    await page.click("[commandfor=more]");
    same("a menu is opened by its button", await isOpen(), { menu: true });
    await page.click("#more button");
    await page.until(() => document.querySelector(".notice")?.textContent === "Removed.");
    same("and closed after one of its buttons", await isOpen(), { menu: false });
    await page.click("[commandfor=add]");
    same("a dialog is opened by its button, with the focus in the first field", { ...(await isOpen()), focus: await page.run(() => document.activeElement.id) }, { dialog: true, focus: "add-title" });
    await page.press("Escape");
    await wait(100);
    same("and closed with Escape", await isOpen(), { dialog: false });
  },
};

const server = await start(program, []);
const browsers = [["Chrome", chrome, 4]];
if (whichFirefox()) browsers.push(["Firefox", firefox, 3]);
else console.log("Firefox wasn't found, so the components are only tested in Chrome. Set FIREFOX to use one");

/** Run one test on a new page. `same` compares some properties of an object with the expected ones. */
async function run(kind, browser, name) {
  const same = (what, is, wanted) => {
    const wrong = Object.keys(wanted).filter((key) => JSON.stringify(is[key]) !== JSON.stringify(wanted[key]));
    if (wrong.length) failed++;
    console.log(wrong.length ? "FAIL" : "ok  ", `${kind}, ${name}: ${what}`, wrong.map((key) => `${key} is ${JSON.stringify(is[key])}, not ${JSON.stringify(wanted[key])}`).join("; "));
  };
  const address = `${server.address}/?test=${encodeURIComponent(`${name} in ${kind}`)}`;
  const page = await browser.open(address, { width: 900, height: 900 });
  try {
    await page.until(connected);
    await tests[name]({ page, browser, address, same, now: (id = "f-reader") => page.run(state, id) });
    // The select field of a combo box is hidden by the script.
    const differences = (await page.differences()).filter((one) => !/select: (tabindex|aria-hidden) is/.test(one));
    same("the page is the same as on the server", { differences }, { differences: [] });
    same("there are no errors in the console", { problems: page.problems }, { problems: [] });
  } catch (error) {
    same(error.stack, {}, { finished: true });
  }
  await page.close();
}

try {
  await Promise.all(browsers.map(async ([kind, launch, lanes]) => {
    const browser = await launch(), todo = names.length ? [...names] : Object.keys(tests);
    await Promise.all(Array.from({ length: lanes }, async () => {
      for (let name = todo.shift(); name; name = todo.shift()) await run(kind, browser, name);
    }));
    await browser.close();
  }));
} finally {
  await server.stop();
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
