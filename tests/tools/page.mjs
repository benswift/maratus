// What a test can do with a page in any browser, built from the few things that the driver of
// that browser gives it: `run`, `navigate` and `mouse`.
import "./stopped.mjs";

export const wait = (time) => new Promise((done) => setTimeout(done, time));

/** Stands between a live page and the server, as `line` in the page. So a test knows what the
 *  server has said, and can make the connection slow or cut it. Runs before the page's scripts. */
export function tap() {
  const Real = globalThis.WebSocket;
  let now = null, isCut = false, isHeld = false;

  const line = globalThis.line = {
    /** The page as the server has it, by all that has got here. */
    html: null,
    /** The events that the server hasn't answered, as in `add?name=Soup`. */
    get asked() { return now?.asked ?? []; },
    /** Messages come up to this much later, in ms, and in their order. */
    late: 0,
    /** Gets each message, and a function that passes it on to the page. */
    hear: (_data, pass) => pass(),
    /** None gets here until this is over, apart from the empty ones, which only say that the
     *  server is still there. */
    hold(state) {
      isHeld = state;
      now?.flush();
    },
    /** Breaks the connection. There's no other one until `mend`. */
    cut() {
      isCut = true;
      now?.close();
    },
    mend() {
      isCut = false;
      now?.end(1006);
    },
    /** Ends the connection as the server does, with this code. */
    end: (code) => now?.end(code),
  };

  globalThis.WebSocket = class {
    asked = [];
    #real;
    #queue = [];
    #due = 0;
    #isOver = false;

    constructor(address) {
      now = this;
      if (isCut) return;
      this.#real = new Real(address);
      this.#real.onmessage = ({ data }) => {
        if (isHeld && !data) return this.onmessage({ data });
        this.#queue.push(data);
        const arrive = () => {
          this.#due++;
          this.flush();
        };
        if (line.late) setTimeout(arrive, line.late * Math.random());
        else arrive();
      };
      this.#real.onclose = ({ code }) => this.end(code);
    }

    flush() {
      while (this.#due > 0 && !isHeld && !this.#isOver) {
        this.#due--;
        const data = this.#queue.shift(), { page, answer, news } = data ? JSON.parse(data) : {};
        if (answer) this.asked.shift();
        line.hear(data, () => {
          if (page !== undefined) line.html = page;
          for (const [at, gone, come] of answer ?? news ?? []) line.html = line.html.slice(0, at) + come + line.html.slice(at + gone);
          this.onmessage({ data });
        });
      }
    }

    send(words) {
      if (words) this.asked.push(words);
      this.#real.send(words);
    }

    close() {
      this.#real?.close();
    }

    end(code) {
      if (this.#isOver) return;
      this.#isOver = true;
      this.asked = [];
      this.onclose({ code });
    }
  };
}

/** Where a live page isn't what the server has last sent, such as a button that has kept the
 *  value of an earlier one. What people have typed or opened doesn't count. Runs in the page. */
function differences() {
  const found = [];
  const compare = (is, wanted, path) => {
    const at = `${path} ${wanted.nodeName.toLowerCase()}`.trim();
    if (is.nodeName !== wanted.nodeName) return found.push(`${at}: there's a ${is.nodeName.toLowerCase()}`);
    if (is.nodeType !== Node.ELEMENT_NODE) return is.nodeValue === wanted.nodeValue || found.push(`${path}: “${is.nodeValue.trim()}”, not “${wanted.nodeValue.trim()}”`);
    if (wanted.getAttribute("phx-update") === "ignore") return;
    const isWaiting = is.hasAttribute("phx-disable-with") && is.hasAttribute("aria-disabled") && !wanted.hasAttribute("aria-disabled");
    for (const name of new Set([...is.getAttributeNames(), ...wanted.getAttributeNames()])) {
      const [one, other] = [is.getAttribute(name), wanted.getAttribute(name)];
      if (one !== other && name !== "open" && !(isWaiting && name === "aria-disabled")) found.push(`${at}: ${name} is ${one}, not ${other}`);
    }
    if (!isWaiting) inside(is, wanted, at);
  };
  const inside = (is, wanted, path) => {
    const [some, others] = [is, wanted].map((one) => [...one.childNodes]);
    if (some.length !== others.length) found.push(`${path}: ${some.length} nodes, not ${others.length}`);
    else some.forEach((one, at) => compare(one, others[at], path));
  };
  const root = document.querySelector("#live");
  if (root && line.html !== null) {
    const template = document.createElement("template");
    template.innerHTML = line.html;
    inside(root, template.content, "");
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
    // The page may have kept messages until now.
    await page.run(() => new Promise((done) => setTimeout(done))).catch(() => {});
  },
  differences: () => page.run(differences),
});
