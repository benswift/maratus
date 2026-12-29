// Scripts for the pages of resources: an editor for Markdown, and times in the reader's time zone.
// The pages also work without this script.
(function () {
  const hooks = (globalThis.maratusHooks ||= {});

  // Without this, a file with too many bytes is only rejected after the browser has sent it.
  hooks["maratus-file"] = {
    mounted() {
      const input = this.el, most = Number(input.dataset.most), megabytes = (bytes) => Math.ceil(bytes / 1e5) / 10;
      input.addEventListener("change", () => {
        const size = input.files[0]?.size ?? 0;
        input.setCustomValidity(size > most ? `This file has ${megabytes(size)} MB. Use one with up to ${megabytes(most)} MB.` : "");
        input.reportValidity();
      });
    },
  };

  // The address has the name of the action that was just done, as in `?did=edit`. The hook
  // removes it once the page has shown the message, so that a reload doesn't show it again.
  hooks["maratus-notices"] = {
    reconnected() {
      const address = new URL(location.href);
      if (!address.searchParams.has("did")) return;
      address.searchParams.delete("did");
      history.replaceState(history.state, "", address);
    },
  };

  // What each button of the editor makes of the chosen text, and how many characters come before
  // it then.
  const tools = {
    bold: (text) => ["**" + (text || "bold") + "**", 2],
    italic: (text) => ["*" + (text || "italic") + "*", 1],
    link: (text) => ["[" + (text || "words") + "](https://)", 1],
    list: (text) => [(text || "one").split("\n").map((line) => "- " + line).join("\n"), 2],
    quote: (text) => [(text || "words").split("\n").map((line) => "> " + line).join("\n"), 2],
  };

  // The server writes the text as any other field, with a toolbar that's hidden until now.
  customElements.define("markdown-editor", class extends HTMLElement {
    connectedCallback() {
      const bar = this.querySelector("[role=toolbar]"), field = this.querySelector("textarea");
      if (!bar?.hidden || !field) return;
      const buttons = [...bar.querySelectorAll("button")];
      // The Tab key leads to one of them, and the arrow keys to the others.
      const lead = (to) => buttons.forEach((button) => (button.tabIndex = button === to ? 0 : -1));
      lead(buttons[0]);
      bar.hidden = false;
      // The mouse leaves the focus in the text.
      bar.addEventListener("mousedown", (event) => event.preventDefault());
      bar.addEventListener("click", ({ target }) => buttons.includes(target) && this.use(target.value, field));
      bar.addEventListener("keydown", (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key], at = buttons.indexOf(event.target);
        if (!step || at < 0) return;
        event.preventDefault();
        const next = buttons[(at + step + buttons.length) % buttons.length];
        lead(next);
        next.focus();
      });
      field.addEventListener("keydown", (event) => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
        const button = buttons.find((one) => one.getAttribute("aria-keyshortcuts") === "Control+" + event.key.toUpperCase());
        if (!button) return;
        event.preventDefault();
        this.use(button.value, field);
      });
    }

    use(tool, field) {
      const from = field.selectionStart, chosen = field.value.slice(from, field.selectionEnd);
      const [text, before] = tools[tool](chosen);
      field.focus();
      // `insertText` is the only way to insert a text so that the browser can undo it.
      if (!document.execCommand("insertText", false, text)) {
        field.setRangeText(text, from, field.selectionEnd, "end");
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
      if (!chosen) field.setSelectionRange(from + before, from + before + text.split("\n")[0].replace(/[*[\]>-]|\(https:\/\/\)/g, "").trim().length);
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
