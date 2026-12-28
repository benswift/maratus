// The search field of a manual, and a few comforts of its menu. Everything else on a page works
// without this script, and then the field leads to the list of all names.
//
// `runHoogleSearch` is in front of this in the finished script.
const root = new URL(".", document.currentScript.src);
const field = document.querySelector("#Search");
const form = field.form;
const menu = document.querySelector("#Menu");

/** The index is a script, because a page on a disk can't fetch a file. */
let index;
const loaded = () => index ??= new Promise((done, failed) => {
  const script = document.createElement("script");
  script.src = new URL("search-index.js", root);
  script.onload = () => done(globalThis.manualIndex);
  script.onerror = () => failed(new Error("the index for the search is missing"));
  document.head.append(script);
});

/** Makes an element, with children that are elements or text. */
const made = (name, given = {}, ...children) => {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(given)) element.setAttribute(key, value);
  element.append(...children);
  return element;
};

// What's found

const looksLikeType = (query) => /->|=>|:/.test(query);

/** Texts with all of the words, those with more of them in their title first. */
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

/** What to show for a query: names, then types that fit, then texts. */
function search(given, query, most) {
  const hits = runHoogleSearch(given.entries, query);
  const named = hits.filter(({ mode }) => mode !== "type"), typed = hits.filter(({ mode }) => mode === "type");
  const shown = new Set(named.slice(0, most).map(({ entry }) => `modules/${entry.m}.html#${entry.h}`));
  return [
    ["Names", named.slice(0, most).map(({ entry }) => ofEntry(entry))],
    ["Types that fit", typed.slice(0, most).map(({ entry }) => ofEntry(entry))],
    ["In the text", inTexts(given, query).filter(({ address }) => !shown.has(address)).slice(0, most).map(ofText)],
  ].filter(([, results]) => results.length);
}

const kinds = { t: "type", k: "constructor", c: "signature", m: "method", v: "value", i: "instance" };
const ofEntry = ({ m, h, k, s, d, also = [] }) => ({ address: `modules/${m}.html#${h}`, main: made("code", {}, s), where: `${kinds[k]} in ${[m, ...also].join(", ")}`, what: d });
const ofText = ({ address, title, where, text, words }) => ({ address, main: made("span", {}, title), where, what: excerpt(text, words) });

/** The part of a text around the first word that somebody looks for, with all of them marked. */
function excerpt(text, words) {
  const first = Math.min(...words.map((word) => text.toLowerCase().indexOf(word)).filter((at) => at >= 0), text.length);
  const start = first < 30 ? 0 : text.indexOf(" ", first - 25) + 1;
  const part = (start ? "… " : "") + text.slice(start, start + 180);
  const pattern = new RegExp(`(${words.map((word) => RegExp.escape(word)).join("|")})`, "iu");
  return part.split(pattern).map((one, at) => at % 2 ? made("mark", {}, one) : one);
}

const inside = ({ main, where, what }) => [main, made("span", { class: "where" }, where), ...(what?.length ? [made("span", { class: "what" }, ...[what].flat())] : [])];

// The list below the field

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
  // Somebody has gone on typing.
  if (mine !== turn) return;
  const groups = search(given, query, 12);
  let at = 0;
  list.replaceChildren(...groups.map(([title, results], number) => made("div", { role: "group", "aria-labelledby": `Results-${number}` },
    made("p", { class: "kind", id: `Results-${number}` }, title),
    ...results.map((one) => made("a", { role: "option", id: `Result-${at++}`, "aria-selected": "false", tabindex: "-1", href: new URL(one.address, root) }, ...inside(one))))));
  if (!groups.length) list.append(made("p", { class: "none" }, `Nothing here has to do with “${query}”.`));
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
// A press on an option would take the focus away from the field before the click.
list.addEventListener("mousedown", (event) => event.preventDefault());
list.addEventListener("click", ({ target }) => { if (target.closest("a")) open(false); });

document.addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest?.("input, textarea, select, [contenteditable]")) return;
  event.preventDefault();
  field.focus();
  field.select();
});

// The list of all names shows what somebody looked for, with links that stay.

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
    if (!groups.length) found.append(made("p", {}, "Nothing here has to do with that. All names are below."));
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
