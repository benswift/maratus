// Scripts for the components of `maratus/ui`. In the layout of a page, this script is loaded with
// `defer`, after live.js if the page is live.
//
// A combo box is a `<combo-box>` with a `<select>`, which contains the value and is displayed if there
// are no scripts. This script displays a text field in front of it, and the options in a list below.
// The element can also contain:
//
// - an `<input type="search">` for the words to search on the server. Its `value` attribute contains
//   the words for which the current options were found. Without this field, the options are filtered
//   in the browser
// - a hidden field whose name ends in `.label`, for the label of the chosen option
// - a `<button>` for adding the option to a list, which is pressed when an option is chosen
//
// An option with `data-kept` is only there because it was chosen before. All elements of this script
// are in the one with `phx-update="ignore"`.
{
  const hooks = (globalThis.maratusHooks ??= {});

  /** A text in lower case and without accents */
  const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

  const make = (tag, attributes, ...content) => {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.append(...content);
    return element;
  };

  const report = (field, ...types) => {
    for (const type of types) field.dispatchEvent(new Event(type, { bubbles: true }));
  };

  let count = 0;

  customElements.define("combo-box", class extends HTMLElement {
    /** Whether the text is a search, and not the label of the chosen option */
    isSearch = false;
    /** Whether to choose the first option as soon as the server has responded to the search */
    isHurried = false;
    /** The marked option in the list, which is chosen with Enter */
    active = null;

    get select() { return this.querySelector("select"); }
    get words() { return this.querySelector('input[type="search"]'); }
    get button() { return this.querySelector(":scope > button"); }

    connectedCallback() {
      const place = this.querySelector(':scope > [phx-update="ignore"]');
      if (this.text || !place || !this.select) return;
      const id = `maratus-combo-${(count += 1)}`;
      // Without this tabindex, the list would be focused with Tab, because it can be scrolled.
      this.list = make("ul", { id, role: "listbox", tabindex: "-1" });
      this.note = make("p", {});
      this.panel = make("div", { popover: "manual" }, this.list, this.note);
      this.status = make("p", { class: "unseen", role: "status" });
      this.text = make("input", {
        type: "text", role: "combobox", autocomplete: "off", autocorrect: "off", spellcheck: "false",
        "aria-autocomplete": "list", "aria-controls": id, "aria-expanded": "false",
      });
      place.append(this.text, this.panel, this.status);
      this.listen();
      this.update();
      if (document.activeElement === this.select) this.text.focus();
      if (this.words && !this.closest("[phx-change]")) console.error("There's no phx-change for the search in", this);
    }

    listen() {
      const { text, panel } = this;
      // The text isn't part of the form, so its events only concern this element.
      text.addEventListener("input", (event) => {
        event.stopPropagation();
        text.setCustomValidity("");
        this.isSearch = true;
        this.isHurried = false;
        this.mark(null);
        this.drawn = null;
        this.search(text.value);
        this.open();
      });
      text.addEventListener("change", (event) => event.stopPropagation());
      text.addEventListener("keydown", (event) => this.press(event));
      text.addEventListener("focus", () => text.select());
      text.addEventListener("click", () => {
        if (this.isSearch) return;
        text.select();
        if (this.isOpen) this.close();
        else this.open();
      });

      // The focus stays in the text field.
      panel.addEventListener("mousedown", (event) => event.preventDefault());
      panel.addEventListener("pointermove", ({ target }) => {
        const item = target.closest("li");
        if (item && item !== this.active) this.mark(item);
      });
      panel.addEventListener("click", ({ target }) => {
        const item = target.closest("li");
        if (item) this.choose(this.optionOf(item));
      });

      // For others, the focus is in the select field. It can also be moved there by the browser, such
      // as by a link.
      const pass = (type) => this.addEventListener(type, (event) => {
        const { target, relatedTarget } = event, { select } = this;
        if (type === "focusin" && target === select) text.focus();
        if (target === text || this.contains(relatedTarget)) event.stopPropagation();
        if (target !== text || this.contains(relatedTarget)) return;
        if (type === "focusout") this.leave();
        select.dispatchEvent(new FocusEvent(type, { bubbles: true, relatedTarget }));
      });
      pass("focusin");
      pass("focusout");

      // The browser's message for an empty field is displayed next to the text.
      this.addEventListener("invalid", (event) => {
        const { target } = event;
        if (target !== this.select) return;
        event.preventDefault();
        const first = [...(target.form?.elements ?? [target])].find((one) => one.willValidate && !one.validity.valid);
        if (first !== target) return;
        text.setCustomValidity(target.validationMessage);
        text.reportValidity();
      }, { capture: true });
    }

    get isOpen() { return this.panel.matches(":popover-open"); }

    /** Display the state of the select field, which may have been changed by the server. */
    update() {
      const { select, text } = this;
      select.tabIndex = -1;
      select.setAttribute("aria-hidden", "true");
      for (const name of ["aria-describedby", "aria-invalid"]) {
        if (select.hasAttribute(name)) text.setAttribute(name, select.getAttribute(name));
        else text.removeAttribute(name);
      }
      text.ariaLabel = this.list.ariaLabel = Array.from(select.labels, (label) => label.textContent.trim().replace(/\s+/g, " ")).join(" ");
      text.ariaRequired = select.required ? "true" : null;
      text.disabled = select.disabled;
      text.placeholder = [...select.options].find((option) => !option.value && !option.disabled)?.label ?? "";
      if (!this.isSearch) this.show();
      if (this.isOpen) this.draw();
      if (this.isAnswered && (this.isHurried || (this.isSearch && !this.isOpen))) queueMicrotask(() => this.conclude());
    }

    /** Display the label of the chosen option. One that was added to a list isn't displayed. */
    show() {
      const chosen = this.select.selectedOptions[0], label = chosen?.value && !this.button ? chosen.label : "";
      if (this.select.validity.valid) this.text.setCustomValidity("");
      // With another default value, this would be a change by somebody according to live.js.
      if (this.text.value !== label) this.text.value = label;
      this.text.defaultValue = label;
    }

    /** Whether the options are those for the current words */
    get isAnswered() { return this.words?.value === this.words?.defaultValue; }

    /** The options for the text */
    get found() {
      const options = [...this.select.options].filter((option) => !option.disabled), words = plain(this.text.value);
      if (!this.isSearch || !words) return options;
      const all = options.filter((option) => option.value);
      if (this.words && this.isAnswered) return all.filter((option) => !("kept" in option.dataset));
      return all.filter((option) => words.split(/\s+/).every((word) => plain(option.label).includes(word)));
    }

    /**
     * The option for an item in the list. It's found by its value, because in an update, the element
     * of an option can be used for another one.
     */
    optionOf({ dataset }) { return [...this.select.options].find((option) => option.value === dataset.value); }

    /** Display the options for the text. Nothing is changed if they're the same as before. */
    draw() {
      const { found, list, note, select, isSearch, active } = this;
      const more = [...select.options].find((option) => option.disabled)?.label ?? "";
      const remark = found.length ? more : this.isAnswered ? "Nothing found" : "Searching…";
      const drawn = JSON.stringify([isSearch, remark, ...found.map((option) => [option.value, option.label, option.selected])]);
      if (drawn === this.drawn) return;
      this.drawn = drawn;
      note.textContent = remark;
      list.replaceChildren(...found.map((option, at) => {
        const item = make("li", { id: `${list.id}-${at}`, role: "option", "aria-selected": "false", "data-value": option.value }, option.label);
        if (option.selected && option.value) item.dataset.chosen = "";
        return item;
      }));
      // With a text, this is the first option, and otherwise the one that was chosen before. Without
      // either, only the option for an empty field can be marked.
      const items = [...list.children], usual = plain(this.text.value) && isSearch ? items[0]
        : items.find(({ dataset }) => isSearch ? !dataset.value : "chosen" in dataset);
      this.mark((active && items.find(({ dataset }) => dataset.value === active.dataset.value)) || usual);
      clearTimeout(this.telling);
      this.telling = setTimeout(() => {
        if (this.isOpen && this.isSearch) this.status.textContent = remark || `${found.length} found`;
      }, 800);
    }

    /** Mark the option in this item of the list. */
    mark(item) {
      this.active?.setAttribute("aria-selected", "false");
      this.active = item ?? null;
      if (!item) return this.text.removeAttribute("aria-activedescendant");
      item.setAttribute("aria-selected", "true");
      item.scrollIntoView({ block: "nearest" });
      this.text.setAttribute("aria-activedescendant", item.id);
    }

    open() {
      if (!this.isOpen) {
        this.text.setCustomValidity("");
        this.panel.showPopover();
        this.text.ariaExpanded = "true";
      }
      this.draw();
    }

    close() {
      if (!this.isOpen) return;
      this.panel.hidePopover();
      this.text.ariaExpanded = "false";
      this.mark(null);
      this.drawn = null;
      this.status.textContent = "";
    }

    press(event) {
      const { key } = event, { isOpen, active, list } = this;
      // These keys are also used for choosing between the suggestions of an input method.
      if (event.isComposing || event.keyCode === 229) return;
      if (key === "ArrowDown" || key === "ArrowUp") {
        event.preventDefault();
        const isDown = key === "ArrowDown", end = () => isDown ? list.firstChild : list.lastChild;
        if (isOpen && event.altKey) return isDown || this.restore();
        if (isOpen) return this.mark((isDown ? active?.nextSibling : active?.previousSibling) ?? end());
        this.open();
        if (!this.active && !event.altKey) this.mark(end());
      } else if (isOpen && key === "Enter") {
        event.preventDefault();
        this.finish();
      } else if (isOpen && key === "Escape") {
        event.preventDefault();
        this.restore();
      } else if (isOpen && key === "Tab" && this.isSearch) this.finish();
    }

    /** Choose the marked option. If there is none yet, wait for the response to the search. */
    finish() {
      if (this.active) return this.choose(this.optionOf(this.active));
      this.isHurried = !this.isAnswered;
      if (!this.isSearch) this.restore();
    }

    /** The server has responded after somebody has pressed Enter or left the field. */
    conclude() {
      const [first] = this.found, { isHurried } = this;
      this.isHurried = false;
      if (isHurried && first) this.choose(first);
      else if (!this.isOpen) this.leave();
    }

    /** Search the options for these words on the server. */
    search(words) {
      if (!this.words || this.words.value === words) return;
      this.words.value = words;
      report(this.words, "input");
    }

    choose(option) {
      const { select, button } = this, label = this.querySelector('input[type="hidden"][name$=".label"]');
      const isOther = !option.selected;
      option.selected = true;
      if (label) label.value = option.value ? option.label : "";
      this.restore();
      if (button) option.value && button.click();
      else if (isOther) report(select, "input", "change");
    }

    /** Close the list, and display the chosen option again. */
    restore() {
      this.close();
      this.isSearch = this.isHurried = false;
      this.search("");
      this.show();
    }

    /**
     * Called when the focus has been moved to another element, and again after the response to the
     * search if it hasn't arrived yet. The name of an option is a choice, and any other text isn't.
     */
    leave() {
      if (this.isSearch && !this.isAnswered) return this.close();
      const text = plain(this.text.value), options = [...this.select.options].filter((option) => !option.disabled);
      const same = this.isSearch && options.find((option) => plain(option.value ? option.label : "") === text);
      if (same) this.choose(same);
      else this.restore();
    }
  });

  // The options may have changed in an update of a live page.
  hooks["maratus-combo"] = { updated() { this.el.update?.(); } };

  const updateAll = (root) => root.querySelectorAll("combo-box").forEach((one) => one.text && one.update());
  addEventListener("reset", ({ target }) => setTimeout(() => updateAll(target)));
  // The select field may have been restored by the browser after a reload.
  addEventListener("pageshow", () => updateAll(document));

  addEventListener("click", (event) => {
    const { target } = event;
    // On a phone, the options of the select field would be displayed after a tap on its label.
    const box = target.closest?.("label")?.control?.closest("combo-box");
    if (box?.text) {
      event.preventDefault();
      box.text.focus();
    }
    // A menu is closed after one of its links or buttons was pressed.
    target.closest?.(".menu > [popover] :is(a, button)")?.closest("[popover]").hidePopover();
  });
}
