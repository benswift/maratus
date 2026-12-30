// Scripts for the pages of resources: an editor for Markdown, and times in the time zone of the
// browser. The pages also work without these scripts.
(function () {
  const hooks = (globalThis.maratusHooks ||= {});

  // Without this check, a file that is too large would only be rejected after the upload.
  hooks["maratus-file"] = {
    mounted() {
      const input = this.el, most = Number(input.dataset.most), megabytes = (bytes) => Math.ceil(bytes / 1e5) / 10;
      input.addEventListener("change", () => {
        const size = input.files[0]?.size ?? 0;
        input.setCustomValidity(size > most ? `The size of this file is ${megabytes(size)} MB, and the maximum is ${megabytes(most)} MB.` : "");
        input.reportValidity();
      });
    },
  };

  // The address contains the name of the action that was just performed, as in `?did=edit`. It's
  // removed after the message has been displayed, so that the message isn't displayed again after a
  // reload.
  hooks["maratus-notices"] = {
    reconnected() {
      const address = new URL(location.href);
      if (!address.searchParams.has("did")) return;
      address.searchParams.delete("did");
      history.replaceState(history.state, "", address);
    },
  };

  // For each button of the editor, the replacement for the selected text, and the number of
  // characters before the text in this replacement
  const tools = {
    bold: (text) => ["**" + (text || "bold") + "**", 2],
    italic: (text) => ["*" + (text || "italic") + "*", 1],
    link: (text) => ["[" + (text || "words") + "](https://)", 1],
    list: (text) => [(text || "one").split("\n").map((line) => "- " + line).join("\n"), 2],
    quote: (text) => [(text || "words").split("\n").map((line) => "> " + line).join("\n"), 2],
  };

  // The text is in an ordinary field from the server, with a toolbar that is hidden until this
  // script is run.
  customElements.define("markdown-editor", class extends HTMLElement {
    connectedCallback() {
      const bar = this.querySelector("[role=toolbar]"), field = this.querySelector("textarea");
      if (!bar?.hidden || !field) return;
      const buttons = [...bar.querySelectorAll("button")];
      // One of the buttons can be reached with the Tab key, and the others with the arrow keys.
      const lead = (to) => buttons.forEach((button) => (button.tabIndex = button === to ? 0 : -1));
      lead(buttons[0]);
      bar.hidden = false;
      // The focus stays in the text when a button is clicked.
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
      // `insertText` is the only way to insert text so that it can be undone in the browser.
      if (!document.execCommand("insertText", false, text)) {
        field.setRangeText(text, from, field.selectionEnd, "end");
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
      if (!chosen) field.setSelectionRange(from + before, from + before + text.split("\n")[0].replace(/[*[\]>-]|\(https:\/\/\)/g, "").trim().length);
    }
  });

  // The time is in a shadow root, because a changed text in the element itself would be replaced by
  // the next update.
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
