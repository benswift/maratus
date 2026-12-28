// What a test can do with a page in any browser, built from the few things that the driver of
// that browser gives it: `run`, `navigate` and `mouse`.
import "./stopped.mjs";

export const wait = (time) => new Promise((done) => setTimeout(done, time));

/** Where a live page isn't what the server has last sent, such as a button that has kept the
 *  value of an earlier one. What people have typed doesn't count. Runs in the page. */
function differences() {
  const found = [];
  const compare = (is, wanted, path) => {
    const at = `${path} ${wanted.nodeName.toLowerCase()}`.trim();
    if (is.nodeName !== wanted.nodeName) return found.push(`${at}: there's a ${is.nodeName.toLowerCase()}`);
    if (is.nodeType !== Node.ELEMENT_NODE) return is.nodeValue === wanted.nodeValue || found.push(`${path}: “${is.nodeValue.trim()}”, not “${wanted.nodeValue.trim()}”`);
    const isWaiting = is.hasAttribute("data-phx-disabled");
    if (wanted.getAttribute("phx-update") === "ignore") return;
    for (const name of new Set([...is.getAttributeNames(), ...wanted.getAttributeNames()])) {
      if (["data-cinch-dirty", "data-phx-disabled", "data-phx-orig-text"].includes(name) || (isWaiting && name === "disabled")) continue;
      const [one, other] = [is.getAttribute(name), wanted.getAttribute(name)];
      if (one !== other && !(is.name === "form.base" && name === "value")) found.push(`${at}: ${name} is ${one}, not ${other}`);
    }
    if (is.nodeName !== "TEXTAREA" && !isWaiting) inside(is, wanted, at);
  };
  const inside = (is, wanted, path) => {
    const [some, others] = [is, wanted].map((one) => [...one.childNodes]);
    if (some.length !== others.length) found.push(`${path}: ${some.length} nodes, not ${others.length}`);
    else some.forEach((one, at) => compare(one, others[at], path));
  };
  for (const view of globalThis.cinchwebSocket?.views.values() ?? []) {
    if (!view.tree) continue;
    const template = document.createElement("template");
    template.innerHTML = CinchLive.renderTree(view.tree, view.components);
    inside(view.el, template.content, "");
  }
  return found;
}

/** The page of a driver, with everything that's built from it.
 * @template {object} Page
 * @param {Page} page */
export const withMore = (page) => Object.assign(page, {
  /** Waits until a function in the page says yes, and tells how long that took in ms. */
  async until(what, { given = [], limit = 10_000 } = {}) {
    const start = performance.now();
    for (;;) {
      // The page can be on its way to another one.
      if (await page.run(what, ...given).catch(() => false)) return Math.round(performance.now() - start);
      if (performance.now() - start > limit) throw new Error(`waited ${limit} ms for ${what} ${JSON.stringify(given)}`);
      await wait(10);
    }
  },
  /** Goes to an address. The browser can drop this if the page is just arriving at another
   *  one, so wait for that first. */
  async go(address) {
    await page.navigate(address);
    await page.until((wanted) => document.readyState === "complete" && location.href === wanted, { given: [new URL(address).href] });
  },
  /** Clicks in the middle of an element, as a mouse does that stays down for `hold` ms. */
  async click(selector, { hold = 0 } = {}) {
    const [x, y] = await page.run(async (selector) => {
      // Firefox scrolls to a text that was just typed when it draws the next frame.
      if (document.activeElement?.matches("input, textarea")) await new Promise(requestAnimationFrame);
      const element = document.querySelector(selector);
      if (!element) throw new Error(`there's no ${selector} to click`);
      element.scrollIntoView({ block: "nearest", behavior: "instant" });
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x + width / 2, y + height / 2];
    }, selector);
    await page.mouse("down", x, y);
    if (hold) await wait(hold);
    await page.mouse("up", x, y);
  },
  differences: () => page.run(differences),
});
