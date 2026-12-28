// Scripts for the pages of resources: forms that keep what was typed when the connection
// breaks, an editor for Markdown, and times in the reader's time zone. The pages also work
// without this script. It runs before the script of live pages.
(function () {
  const hooks = (globalThis.cinchwebHooks ||= {});

  const fields = (form) => {
    const texts = {};
    for (const [name, text] of new FormData(form)) {
      if (typeof text !== "string") continue;
      if (name.endsWith("[]")) (texts[name.slice(0, -2)] ||= []).push(text);
      else texts[name] = text;
    }
    return texts;
  };

  // The same as `checksum` in cinchweb/resource/form: 32 bits of FNV-1a.
  const checksum = (text) => {
    let sum = 0x811c9dc5;
    for (const byte of new TextEncoder().encode(text)) sum = Math.imul(sum ^ byte, 0x01000193);
    return String(sum >>> 0);
  };

  const typedFields = (form) => [...form.querySelectorAll("input:not([type=hidden]), select, textarea")].filter((field) => field.name);
  const isTick = (field) => field.type === "checkbox";
  const textIn = (field) => (isTick(field) ? (field.checked ? "yes" : "no") : field.value);
  const turnOf = (field) => field.closest("[data-turn]")?.dataset.turn ?? "";

  // The text that the server last gave a field. A widget has it in `data-text`.
  const givenText = (field) => {
    const widget = field.closest("[data-text]");
    if (widget) return widget.dataset.text;
    if (isTick(field)) return field.defaultChecked ? "yes" : "no";
    if (field.options) return [...field.options].find((option) => option.defaultSelected)?.value ?? "";
    return field.defaultValue;
  };

  const put = (field, text) => {
    if (isTick(field)) field.checked = text === "yes";
    else if (field.value !== text) field.value = text;
    if (field.selectedIndex < 0) field.selectedIndex = 0;
  };

  // Somebody can type while an update is on its way. So the texts in the browser stay as they
  // are, unless `data-turn` has changed and names the text that's in the field, and the one
  // that it started from. Whenever a field changes, by typing or by an update, the hook reports
  // it as it is then. cinchweb/resource/form has the server's side.
  //
  // The server drops the form when the connection ends. So after a reconnection the hook
  // sends everything that was in the form before.
  hooks["cinchweb-form"] = {
    mounted() {
      this.isCut = true;
      this.isTyped = false;
      this.held = null;
      this.shown = [];
      this.due = new Set();
      this.fieldsLeft = new Set();
      this.tries = Number(this.el.dataset.tries);
      this.added = Number(this.el.dataset.added);
      const { signal } = (this.gone = new AbortController());
      addEventListener("beforeunload", (event) => {
        if (this.el.dataset.changed === "yes" || (this.isCut && this.isTyped)) event.preventDefault();
      }, { signal });
      this.el.addEventListener("input", ({ target }) => {
        this.isTyped = true;
        this.report(target.name);
      });
      // This event has all fields.
      this.el.addEventListener("submit", () => this.due.clear());
      // An error that appears while a mouse button is down would move the button under the
      // mouse, and then there's no click. So the hook sends nothing until the release.
      this.el.addEventListener("focusout", ({ target }) => {
        if (!target.name || target.name.startsWith("form.")) return;
        this.fieldsLeft.add(target.name);
        this.due.add(target.name);
        this.send();
      });
      addEventListener("pointerdown", () => (this.isPressed = true), { signal, capture: true });
      for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => {
        this.isPressed = false;
        setTimeout(() => this.send());
      }, { signal, capture: true });
    },
    beforeUpdate() {
      if (this.isCut && !this.held) {
        this.held = fields(this.el);
        this.isMine = this.isTyped || this.el.dataset.changed === "yes";
        if (this.el.dataset.tries !== "0") this.held["form.tried"] = "yes";
      }
      this.shown = typedFields(this.el).map((field) => [field, textIn(field), turnOf(field)]);
    },
    updated() {
      for (const [field, text, before] of this.shown) {
        const turn = turnOf(field), [, over, from, base] = turn.split(" ");
        const isTurned = turn !== before && over === checksum(text) && from === this.baseOf(field.name);
        put(field, isTurned ? givenText(field) : text);
        if (!isTurned) continue;
        this.setBase(field.name, base);
        this.report(field.name);
      }
      const tries = Number(this.el.dataset.tries), added = Number(this.el.dataset.added);
      // The client restores the focus after an update, so these run after that.
      if (!this.isCut && added > this.added) queueMicrotask(() => this.startAgain());
      if (!this.isCut && tries > this.tries) queueMicrotask(() => this.showProblem());
      this.tries = tries;
      this.added = added;
    },
    disconnected() {
      this.isCut = true;
      this.held = null;
    },
    reconnected() {
      const held = this.held;
      this.isCut = false;
      this.held = null;
      this.due.clear();
      if (held && (this.isMine || held["form.version"] !== this.el.elements["form.version"].value)) this.pushEvent("typed", held);
    },
    destroyed() {
      clearTimeout(this.timer);
      this.gone.abort();
    },
    // The choice beside an Add button isn't part of the form until somebody presses that.
    report(name) {
      if (!name || name.startsWith("form.add.")) return;
      this.due.add(name);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.send(), 250);
    },
    send() {
      if (this.isCut || this.isPressed || !this.due.size) return;
      const texts = fields(this.el);
      const report = { "form.base": texts["form.base"], "form.left": [...this.fieldsLeft].join(" ") };
      for (const name of this.due) report[name] = texts[name];
      this.due.clear();
      this.fieldsLeft.clear();
      this.pushEvent("typed", report);
    },
    // `form.base` has the checksum for each field, as in `name:3254 job:9917`.
    baseOf(name) {
      return this.el.elements["form.base"].value.split(" ").find((one) => one.startsWith(name + ":"))?.slice(name.length + 1);
    },
    setBase(name, base) {
      const bases = this.el.elements["form.base"];
      bases.value = [...bases.value.split(" ").filter((one) => !one.startsWith(name + ":")), name + ":" + base].join(" ");
    },
    startAgain() {
      this.isTyped = false;
      this.el.reset();
      this.el.querySelector("input:not([type=hidden]), select, textarea")?.focus();
    },
    showProblem() {
      this.el.querySelector("[aria-invalid=true], .theirs button")?.focus();
    },
  };

  // The address has the name of the action that was just done, as in `?did=edit`. The hook
  // removes it once the page has shown the message, so that a reload doesn't show it again.
  // Without this, a file with too many bytes is only rejected after the browser has sent it.
  hooks["cinchweb-file"] = {
    mounted() {
      const input = this.el, most = Number(input.dataset.most), megabytes = (bytes) => Math.ceil(bytes / 1e5) / 10;
      input.addEventListener("change", () => {
        const size = input.files[0]?.size ?? 0;
        input.setCustomValidity(size > most ? `This file has ${megabytes(size)} MB. Use one with up to ${megabytes(most)} MB.` : "");
        input.reportValidity();
      });
    },
  };

  hooks["cinchweb-notices"] = {
    reconnected() {
      const address = new URL(location.href);
      if (!address.searchParams.has("did")) return;
      address.searchParams.delete("did");
      history.replaceState(history.state, "", address);
    },
  };

  // Shows a message when the connection has been gone for more than two seconds.
  const saying = document.createElement("p");
  const texts = {
    connecting: "",
    disconnected: "The connection is gone. What you type stays here until it's back.",
    waiting: "The server can't show this page at the moment. What you type stays here, and the page tries again in a few seconds.",
    refused: "This page can't be updated any more. Copy what you still need, then reload it.",
  };
  let timer;
  new MutationObserver(() => {
    clearTimeout(timer);
    const text = texts[document.documentElement.dataset.live] || "";
    timer = setTimeout(() => {
      saying.className = text ? "notice bad cut" : "";
      saying.textContent = text;
    }, text ? 2000 : 0);
  }).observe(document.documentElement, { attributeFilter: ["data-live"] });
  addEventListener("DOMContentLoaded", () => {
    saying.setAttribute("role", "status");
    document.body.append(saying);
  });

  const tools = [
    ["Bold", "b", (text) => ["**" + (text || "bold") + "**", 2]],
    ["Italic", "i", (text) => ["*" + (text || "italic") + "*", 1]],
    ["Link", "k", (text) => ["[" + (text || "words") + "](https://)", 1]],
    ["List", null, (text) => [(text || "one").split("\n").map((line) => "- " + line).join("\n"), 2]],
    ["Quote", null, (text) => [(text || "words").split("\n").map((line) => "> " + line).join("\n"), 2]],
  ];

  // The server only changes the attributes of this element. Its children, the text, the
  // selection and the undo history stay in the browser. An attribute such as `data-invalid`
  // becomes `aria-invalid` of the field.
  customElements.define("markdown-editor", class extends HTMLElement {
    static observedAttributes = ["data-invalid", "data-describedby"];

    connectedCallback() {
      if (this.field) return;
      this.field = this.querySelector("textarea");
      if (!this.field) return;
      const sent = (this.dataset.sends || "").split(" ");
      for (const type of ["click", "input", "change", "keydown", "keyup", "focusin", "focusout"])
        if (!sent.includes(type)) this.addEventListener(type, (event) => event.stopPropagation());
      this.field.before(this.toolbar());
      this.field.addEventListener("keydown", (event) => {
        const tool = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && tools.find(([, key]) => key === event.key);
        if (!tool) return;
        event.preventDefault();
        this.use(tool);
      });
    }

    toolbar() {
      const bar = document.createElement("div");
      bar.setAttribute("role", "toolbar");
      bar.setAttribute("aria-label", "Markdown");
      bar.setAttribute("aria-controls", this.field.id);
      const buttons = tools.map((tool, at) => {
        const [name, key] = tool, button = document.createElement("button");
        button.type = "button";
        button.textContent = name;
        button.tabIndex = at === 0 ? 0 : -1;
        if (key) button.setAttribute("aria-keyshortcuts", "Control+" + key.toUpperCase());
        button.addEventListener("click", () => this.use(tool));
        return button;
      });
      bar.addEventListener("keydown", (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key], at = buttons.indexOf(event.target);
        if (!step || at < 0) return;
        event.preventDefault();
        const next = buttons[(at + step + buttons.length) % buttons.length];
        buttons.forEach((button) => (button.tabIndex = button === next ? 0 : -1));
        next.focus();
      });
      bar.append(...buttons);
      return bar;
    }

    use([, , change]) {
      const field = this.field, from = field.selectionStart, chosen = field.value.slice(from, field.selectionEnd);
      const [text, before] = change(chosen);
      field.focus();
      // `insertText` is the only way to insert a text so that the browser can undo it.
      if (!document.execCommand("insertText", false, text)) {
        field.setRangeText(text, from, field.selectionEnd, "end");
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
      if (!chosen) field.setSelectionRange(from + before, from + before + text.split("\n")[0].replace(/[*[\]>-]|\(https:\/\/\)/g, "").trim().length);
    }

    attributeChangedCallback(name, before, after) {
      const attribute = name.replace("data-", "aria-");
      if (after === null) this.field?.removeAttribute(attribute);
      else this.field?.setAttribute(attribute, after);
    }
  });

  // The time is in a shadow root, because an update would replace a changed text inside.
  customElements.define("local-time", class extends HTMLElement {
    static observedAttributes = ["datetime"];

    connectedCallback() {
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.attributeChangedCallback();
    }

    attributeChangedCallback() {
      const time = new Date(this.getAttribute("datetime"));
      if (!this.shadowRoot) return;
      if (isNaN(time)) this.shadowRoot.replaceChildren(document.createElement("slot"));
      else this.shadowRoot.textContent = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(time);
    }
  });
})();
