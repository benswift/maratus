// The search field of a manual, the menu with the versions of the package, the buttons for copying
// code, and some additional functions for the main menu. Everything else on a page works without this script. Without it,
// submitting the search form opens the list of all names, and there's a link to a page with all
// versions.
//
// In the generated script, `runHoogleSearch` is defined before this code.
const root = new URL(".", document.currentScript.src);
const field = document.querySelector("#Search");
const form = field.form;
const menu = document.querySelector("#Menu");

/** The index is a script, because files can't be fetched by a page that was opened from a disk. */
let index;
const loaded = () => index ??= new Promise((done, failed) => {
  const script = document.createElement("script");
  script.src = new URL("search-index.js", root);
  script.onload = () => done(globalThis.manualIndex);
  script.onerror = () => failed(new Error("the search index is missing"));
  document.head.append(script);
});

/** Create an element. The children are elements or strings. */
const made = (name, given = {}, ...children) => {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(given)) element.setAttribute(key, value);
  element.append(...children);
  return element;
};

// Searching

const looksLikeType = (query) => /->|=>|:/.test(query);

/**
 * The texts that contain all of the words, in descending order of their scores. A word in the title
 * increases the score more than one in the text.
 */
function inTexts({ entries, texts }, query) {
  const words = query.toLowerCase().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word) && !/^(\+|-|is:|kind:|module:)/.test(word));
  if (!words.length || looksLikeType(query)) return [];
  const all = [
    ...texts.map(({ a, p, t, w }) => ({ address: a, title: t, where: p, text: w })),
    ...entries.filter(({ w }) => w).map(({ m, n, h, w }) => ({ address: `modules/${m}.html#${h}`, title: n, where: m, text: w })),
  ];
  return all.flatMap((one) => {
    const title = one.title.toLowerCase(), text = one.text.toLowerCase();
    if (!words.every((word) => title.includes(word) || text.includes(word))) return [];
    const score = words.reduce((sum, word) => sum + (title.includes(word) ? 10 : 0) + Math.min(text.split(word).length - 1, 5), 0);
    return [{ ...one, words, score }];
  }).sort((a, b) => b.score - a.score);
}

/** The results for a query: names, then matching types, then texts. */
function search(given, query, most) {
  const hits = runHoogleSearch(given.entries, query);
  const named = hits.filter(({ mode }) => mode !== "type"), typed = hits.filter(({ mode }) => mode === "type");
  const shown = new Set(named.slice(0, most).map(({ entry }) => `modules/${entry.m}.html#${entry.h}`));
  return [
    ["Names", named.slice(0, most).map(({ entry }) => ofEntry(entry))],
    ["Matching types", typed.slice(0, most).map(({ entry }) => ofEntry(entry))],
    ["In the text", inTexts(given, query).filter(({ address }) => !shown.has(address)).slice(0, most).map(ofText)],
  ].filter(([, results]) => results.length);
}

const kinds = { t: "type", k: "constructor", c: "signature", m: "method", v: "value", i: "instance" };
const ofEntry = ({ m, h, k, s, d, also = [] }) => ({ address: `modules/${m}.html#${h}`, main: made("code", {}, s), where: `${kinds[k]} in ${[m, ...also].join(", ")}`, what: d });
const ofText = ({ address, title, where, text, words }) => ({ address, main: made("span", {}, title), where, what: excerpt(text, words) });

/** A part of the text around the first of these words, in which all of them are highlighted. */
function excerpt(text, words) {
  const first = Math.min(...words.map((word) => text.toLowerCase().indexOf(word)).filter((at) => at >= 0), text.length);
  const start = first < 30 ? 0 : text.indexOf(" ", first - 25) + 1;
  const part = (start ? "… " : "") + text.slice(start, start + 180);
  const pattern = new RegExp(`(${words.map((word) => RegExp.escape(word)).join("|")})`, "iu");
  return part.split(pattern).map((one, at) => at % 2 ? made("mark", {}, one) : one);
}

const inside = ({ main, where, what }) => [main, made("span", { class: "where" }, where), ...(what?.length ? [made("span", { class: "what" }, ...[what].flat())] : [])];

// The list of results below the field

const list = made("div", { id: "Results", class: "found", role: "listbox", "aria-label": "Results", hidden: "" });
const status = made("p", { role: "status", class: "unseen" });
form.append(list, status);
for (const [name, value] of Object.entries({ role: "combobox", "aria-controls": "Results", "aria-expanded": "false", "aria-autocomplete": "list" })) field.setAttribute(name, value);

const options = () => [...list.querySelectorAll("[role=option]")];
const active = () => list.querySelector("[aria-selected=true]");

function open(is) {
  list.hidden = !is;
  field.setAttribute("aria-expanded", String(is));
  if (!is) activate(null);
}

function activate(option) {
  active()?.setAttribute("aria-selected", "false");
  option?.setAttribute("aria-selected", "true");
  option?.scrollIntoView({ block: "nearest" });
  if (option) field.setAttribute("aria-activedescendant", option.id);
  else field.removeAttribute("aria-activedescendant");
}

let turn = 0;
async function look() {
  const query = field.value.trim(), mine = ++turn;
  if (!query) return open(false);
  const given = await loaded();
  // The input has changed in the meantime.
  if (mine !== turn) return;
  const groups = search(given, query, 12);
  let at = 0;
  list.replaceChildren(...groups.map(([title, results], number) => made("div", { role: "group", "aria-labelledby": `Results-${number}` },
    made("p", { class: "kind", id: `Results-${number}` }, title),
    ...results.map((one) => made("a", { role: "option", id: `Result-${at++}`, "aria-selected": "false", tabindex: "-1", href: new URL(one.address, root) }, ...inside(one))))));
  if (!groups.length) list.append(made("p", { class: "none" }, `No results for “${query}”.`));
  status.textContent = at === 1 ? "1 result" : `${at} results`;
  open(true);
}

field.addEventListener("focus", () => { loaded(); if (field.value) look(); });
field.addEventListener("input", look);
field.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  const all = options(), at = all.indexOf(active());
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (list.hidden) look();
    else if (all.length) activate(all[event.key === "ArrowDown" ? (at + 1) % all.length : at <= 0 ? all.length - 1 : at - 1]);
  } else if (event.key === "Enter" && !list.hidden && at >= 0) {
    event.preventDefault();
    all[at].click();
  } else if (event.key === "Escape") {
    event.preventDefault();
    if (!list.hidden) open(false);
    else if (field.value) field.value = "";
    else field.blur();
  }
});
form.addEventListener("focusout", ({ relatedTarget }) => { if (!form.contains(relatedTarget)) open(false); });
// Without this, the field would lose the focus when an option is pressed, before the click.
list.addEventListener("mousedown", (event) => event.preventDefault());
list.addEventListener("click", ({ target }) => { if (target.closest("a")) open(false); });

document.addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest?.("input, textarea, select, [contenteditable]")) return;
  event.preventDefault();
  field.focus();
  field.select();
});

// On the page with all names, the results for the query in the address are displayed permanently.

const found = document.querySelector("#Found");
const asked = found && new URLSearchParams(location.search).get("q");
if (asked) {
  field.value = asked;
  loaded().then((given) => {
    const groups = search(given, asked, 100);
    document.querySelector("h1").textContent = `Results for “${asked}”`;
    found.replaceChildren(...groups.flatMap(([title, results]) => [
      made("h2", {}, title),
      made("ul", { class: "results", role: "list" }, ...results.map((one) => made("li", {}, made("a", { href: new URL(one.address, root) }, one.main), ...inside(one).slice(1)))),
    ]));
    if (!groups.length) found.append(made("p", {}, "No results. All names are listed below."));
    else document.querySelector(".summary.all").hidden = true;
    found.hidden = false;
  });
}

// The menu

const here = menu.querySelector("[aria-current]");
if (here) menu.scrollTop = here.offsetTop - menu.clientHeight / 3;
menu.addEventListener("click", ({ target }) => { if (target.closest("a") && menu.matches(":popover-open")) menu.hidePopover(); });

if (CSS.supports("scroll-target-group: auto")) {
  const sync = () => {
    const current = menu.querySelector(".names a:target-current");
    for (const link of menu.querySelectorAll(".names a")) link.toggleAttribute("data-here", link === current), link === current ? link.setAttribute("aria-current", "true") : link.removeAttribute("aria-current");
  };
  document.addEventListener("scrollend", sync);
}

// The buttons for copying code. In an example, the results aren't copied. On a touch screen, people
// select the text instead. The clipboard isn't available on a page from another computer without
// HTTPS.

if (navigator.clipboard && matchMedia("(any-hover: hover)").matches) {
  for (const block of document.querySelectorAll("#Content :is(.example, pre[tabindex]:not(.source pre))")) {
    const parts = block.matches("pre") ? [block] : [...block.querySelectorAll(":scope > pre")];
    const button = made("button", { type: "button", class: "copy" }, "Copy");
    let reset;
    button.addEventListener("click", async () => {
      const text = parts.map((part) => part.textContent.trimEnd()).join("\n\n");
      button.textContent = status.textContent = await navigator.clipboard.writeText(text).then(() => "Copied", () => "Not copied");
      clearTimeout(reset);
      reset = setTimeout(() => { button.textContent = "Copy"; status.textContent = ""; }, 2000);
    });
    if (block.matches("pre")) {
      const around = made("div", { class: "copyable" });
      block.replaceWith(around);
      around.append(block, button);
    } else block.append(button);
  }
}

// The frames around the results of examples. The height of each one is that of its content, also after
// something in it was opened. Without scripts, all of them have the same height, and can be resized.

/** Adjust the height of a frame. A dialog or a menu that is open isn't part of the page's height. */
function fit(frame) {
  const page = frame.contentDocument, { documentElement: root, defaultView: view } = page;
  const open = [...page.querySelectorAll("dialog[open], :popover-open")];
  const resize = (size) => { frame.style.blockSize = `${Math.min(Math.ceil(size), 3000)}px`; };
  // The position in the manual would change if the page were shorter in the meantime.
  const around = frame.parentElement;
  around.style.minBlockSize = `${around.offsetHeight}px`;
  resize(0);
  let size = root.scrollHeight;
  if (open.length) {
    // Its height is limited by that of the window, and its position can depend on it.
    resize(800);
    size = Math.max(size, ...open.map((one) => Math.max(one.offsetHeight, one.scrollHeight) + 64));
    resize(size);
    size = Math.max(size, ...open.map((one) => one.getBoundingClientRect().bottom + 16));
  }
  // The second part is the height of a horizontal scrollbar.
  resize(size + view.innerHeight - root.clientHeight);
  around.style.minBlockSize = "";
}

for (const frame of document.querySelectorAll(".example iframe")) {
  let sizes;
  const start = () => {
    sizes?.disconnect();
    const page = frame.contentDocument;
    if (page?.URL !== "about:srcdoc" || !page.body) return;
    frame.style.resize = "none";
    sizes = new ResizeObserver(() => requestAnimationFrame(() => { if (frame.contentDocument === page) fit(frame); }));
    for (const one of [page.documentElement, page.body, ...page.body.children, ...page.querySelectorAll("dialog, [popover]")]) sizes.observe(one);
  };
  frame.addEventListener("load", start);
  if (frame.contentDocument?.readyState === "complete") start();
}

// The versions of the package

const versions = document.querySelector("#Versions");
// This isn't defined for a manual that isn't in a folder for its version.
const known = globalThis.manualVersions;
if (versions && known) {
  const [mine] = root.pathname.split("/").slice(-2).map(decodeURIComponent);
  const page = decodeURIComponent(location.pathname.slice(root.pathname.length)) || "index.html";
  const without = known.without[page] ?? [];
  /** The address of this page in another version, or of the first page if there's no such page. */
  const there = (version) => new URL(`../${version}/${without.includes(version) ? "index.html" : page + location.search + location.hash}`, root);

  // The addresses depend on the position on the page.
  versions.addEventListener("beforetoggle", ({ newState }) => {
    if (newState !== "open") return;
    versions.replaceChildren(made("ul", { role: "list" }, ...known.all.map(({ version, cinch }) => made("li", {},
      made("a", { href: there(version), ...(version === mine ? { "aria-current": "true" } : {}) },
        made("span", {}, version),
        made("span", { class: "revision" }, cinch ? `Cinch ${cinch}` : ""),
        made("span", {}, without.includes(version) ? "without this page" : version === known.newest ? "newest" : ""))))));
  });

  // The newest version isn't the first one if there is a preview of the next one.
  const at = (version) => known.all.findIndex((one) => one.version === version);
  if (at(mine) > at(known.newest)) {
    document.querySelector("main").prepend(made("p", { class: "outdated" }, `This is version ${mine}. The newest one is `, made("a", { href: there(known.newest) }, known.newest), "."));
  }
}
