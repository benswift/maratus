// Functions for a page in any browser. They're based on the few functions that have to be provided
// for each browser: `run`, `navigate` and `mouse`.
import "./stopped.mjs";

export const wait = (time) => new Promise((done) => setTimeout(done, time));

/**
 * Intercept the messages between a live page and the server, with the variable `line` in the page.
 * This way, a test can read the messages of the server, and delay or close the connection. This has
 * to be run before the scripts of the page.
 */
export function tap() {
  const Real = globalThis.WebSocket;
  let now = null, isCut = false, isHeld = false;

  const line = globalThis.line = {
    /** The current page on the server, according to all messages that have arrived. */
    html: null,
    /** The events without a response so far, such as `add?name=Soup`. */
    get asked() { return now?.asked ?? []; },
    /** The maximum delay of messages in ms. Their order isn't changed. */
    late: 0,
    /** Called with each message, and a function with which it's passed on to the page. */
    hear: (_data, pass) => pass(),
    /**
     * Hold back all messages until this is over, apart from the empty ones, which only show that
     * the server is still available.
     */
    hold(state) {
      isHeld = state;
      now?.flush();
    },
    /** Close the connection. No other one is possible until `mend` is called. */
    cut() {
      isCut = true;
      now?.close();
    },
    mend() {
      isCut = false;
      now?.end(1006);
    },
    /** Close the connection with this code, like the server. */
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

/**
 * The differences between a live page and the last content from the server, such as a button with
 * an old value. Text that was typed and elements that were opened by people don't count, and
 * waiting buttons and elements with `phx-update="ignore"` aren't compared. This is run in the page.
 */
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

/**
 * Add all of these functions to a page.
 * @template {object} Page
 * @param {Page} page
 */
export const withMore = (page) => Object.assign(page, {
  /** Wait until the result of a function in the page is true, and return the time in ms. */
  async until(what, { given = [], limit = 10_000 } = {}) {
    const start = performance.now();
    for (;;) {
      // This fails while another page is being loaded.
      if (await page.run(what, ...given).catch(() => false)) return Math.round(performance.now() - start);
      if (performance.now() - start > limit) throw new Error(`waited ${limit} ms for ${what} ${JSON.stringify(given)}`);
      await wait(10);
    }
  },
  /**
   * Open an address. This can be cancelled by the browser if another page is just being loaded, so
   * wait for that first.
   */
  async go(address) {
    await page.navigate(address);
    await page.until((wanted) => document.readyState === "complete" && location.href === wanted, { given: [new URL(address).href] });
  },
  /**
   * Click in the middle of an element. The mouse button is held down for `hold` ms. `scripts` is
   * whether scripts can run in the page.
   */
  async click(selector, { hold = 0, scripts = true } = {}) {
    // The element is at another position until the stylesheets are loaded.
    await page.until(() => document.readyState === "complete");
    const [x, y] = await page.run(async (selector) => {
      // In Firefox, the page is scrolled to a text that was just typed when the next frame is
      // drawn.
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
    // The page may have held back messages until now.
    if (scripts) await page.run(() => new Promise((done) => setTimeout(done))).catch(() => {});
  },
  differences: () => page.run(differences),
});
