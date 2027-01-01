// Keep a live page up to date with the version on the server, and send events from the page to the
// server. In the layout of a page, this script is loaded with `defer`, before any other scripts.
//
// The page connects to its own address. The first message contains the complete HTML of the page,
// and later ones contain only the differences: the offset of the first different character, the
// number of characters to remove, and the text to insert, as in {"answer":[[118,6,"Pizza"]]}. A
// message with `answer` is the response to an event from this page, in the order of the events, and
// one with `news` is an update for another reason. If a response also contains `failed`, the event
// had no effect. An event is a name with a query string, as in `add?name=Pizza`. An empty message
// is sent to check whether the other side is still connected. The counterpart on the server is
// `maratus/serve`.
{
  const root = document.getElementById("live");
  const ignored = '[phx-update="ignore"]';
  const isBox = (field) => field.type === "checkbox" || field.type === "radio";
  const isTypedIn = (field) => field.localName === "textarea" || (field.localName === "input" && !isBox(field));

  // The version on the server

  /** The HTML of the current version on the server */
  let html = "";
  /** For each element, the corresponding element in the last version from the server */
  const given = new WeakMap();

  /** Store `version` as the last version from the server, for `node` and all elements inside it. */
  const remember = (node, version) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const inside = version.querySelectorAll("*");
    given.set(node, version);
    node.querySelectorAll("*").forEach((one, at) => given.set(one, inside[at]));
  };

  // Elements in two versions of the page are matched if they have the same tag name, and the same
  // `phx-key`, or `id` if there is no `phx-key`.
  const kindOf = (node) =>
    `${node.nodeName} ${node.getAttribute?.("phx-key") ?? node.getAttribute?.("id") ?? ""}`;

  /**
   * Update the content of an element to this version, without changing anything that's the same. If
   * there are several matching elements, the one at the same position is used, or else the first
   * one.
   */
  const fill = (parent, version) => {
    const old = [...parent.childNodes], left = Map.groupBy(old, kindOf);
    const found = Array.from(version.childNodes, (one, at) => {
      const alike = left.get(kindOf(one)) ?? [];
      return alike.splice(Math.max(alike.indexOf(old[at]), 0), 1)[0];
    });
    for (const rest of left.values()) for (const node of rest) node.remove();
    let next = parent.firstChild;
    version.childNodes.forEach((one, at) => {
      const node = found[at] ?? one.cloneNode(true);
      if (node === next) next = next.nextSibling;
      // With this, the focus and the scroll position are kept. It isn't available in Safari yet.
      else if (found[at] && parent.moveBefore) parent.moveBefore(node, next);
      else {
        if (!found[at]) remember(node, one);
        parent.insertBefore(node, next);
      }
      if (found[at]) follow(node, one);
    });
  };

  /**
   * Update the attributes that were changed on the server. Attributes that were set by the browser
   * or a script stay the same, such as `open` on a `<details>`.
   */
  const follow = (node, version) => {
    if (node.nodeType !== Node.ELEMENT_NODE) {
      if (node.data !== version.data) node.data = version.data;
      return;
    }
    if (node.matches(ignored) || busy.has(node)) return;
    const before = given.get(node) ?? node;
    for (const name of new Set([...before.getAttributeNames(), ...version.getAttributeNames()])) {
      const value = version.getAttribute(name);
      if (value === before.getAttribute(name) || value === node.getAttribute(name)) continue;
      if (value === null) node.removeAttribute(name);
      else node.setAttributeNode(version.getAttributeNode(name).cloneNode());
    }
    given.set(node, version);
    fill(node, version);
  };

  const nothing = () => {};
  /**
   * Return the focus to a field that was removed in an update, if the field is there again after
   * one of the next responses. After a new connection, fields that depend on a previous choice are
   * missing until the response for their form has arrived.
   */
  let returnLater = nothing;

  /**
   * Store which element has the focus, and return a function that restores the focus after an
   * update.
   */
  const holdFocus = () => {
    const element = document.activeElement;
    if (!element || element === document.body) return returnLater;
    if (!root.contains(element)) return nothing;
    const id = element.getAttribute("id"), name = (isTypedIn(element) || element.options) && element.getAttribute("name");
    const { selectionStart: from, selectionEnd: to, selectionDirection: way } = element;
    // Reading these properties forces a layout, so they're only read for elements with a selection.
    const { scrollTop, scrollLeft } = typeof from === "number" ? element : {};
    const back = () => {
      const there = root.contains(element) ? element
        : (id && root.querySelector(`#${CSS.escape(id)}`))
          || (name && root.querySelector(`${element.localName}[name="${CSS.escape(name)}"]`));
      returnLater = there ? nothing : back;
      if (!there) return;
      if (there !== document.activeElement) there.focus({ preventScroll: true });
      if (typeof from !== "number" || typeof there.selectionStart !== "number") return;
      if (there.selectionStart !== from || there.selectionEnd !== to) there.setSelectionRange(from, to, way);
      Object.assign(there, { scrollTop, scrollLeft });
    };
    return back;
  };

  let isDrawing = false;

  /** Update the page to the HTML in `html`. */
  const draw = (isAnswer) => {
    isDrawing = true;
    const version = document.createElement("template"), old = [...hooks];
    version.innerHTML = html;
    for (const [, hook] of old) call(hook, "beforeUpdate");
    const returnFocus = holdFocus();
    const before = new Map(fields().map((field) => [field, noteOf(field)]));
    fill(root, version.content);
    showTimes();
    const open = fields().filter((field) => unanswered.has(field) && field.type !== "hidden" && bound(field, "change"));
    for (const field of fields()) if (!field.closest(ignored)) settle(field, before.get(field), isAnswer, open);
    for (const [element, hook] of old) {
      if (root.contains(element)) call(hook, "updated");
      else {
        hooks.delete(element);
        call(hook, "destroyed");
      }
    }
    returnFocus();
    isDrawing = false;
    startHooks();
  };

  // Fields

  /** The number of changes by this person */
  let changes = 0;
  /** Fields with a change to which the server hasn't responded yet, and the number of the change */
  const unanswered = new WeakMap();
  /**
   * The fields of this person: those that they have changed, and those that were changed or added
   * in the response to one of their events. Once a field is changed by an update with another
   * cause, it isn't one of them any more.
   */
  const own = new WeakSet();
  /** Fields in which this person has typed since they were focused */
  const typed = new WeakSet();
  /**
   * The content of a field at the last `input` event, or after a later change by an update
   */
  const reported = new WeakMap();

  const fields = () => [...root.querySelectorAll("input, select, textarea")];
  const fieldsOf = (form) => fields().filter((field) => field.form === form);

  /** A radio button with the others in its group, or any other field on its own */
  const together = (field) => field.type !== "radio" || !field.name ? [field]
    : [...root.querySelectorAll(`input[type="radio"][name="${CSS.escape(field.name)}"]`)].filter((one) => one.form === field.form);

  const valuesOf = (options) => JSON.stringify(options.map((option) => option.value));

  // The text of a time field with the attribute `phx-utc` is in UTC on the server and in events, and
  // in the time zone of the browser on the page.
  const isTime = (field) => field.type === "datetime-local" && field.hasAttribute("phx-utc");
  /**
   * For each of these fields, the last text that was displayed by this script, and the same time in
   * UTC. The conversion of the displayed text can be ambiguous, because an hour is repeated when
   * the clocks are put back.
   */
  const times = new WeakMap();

  const isoOf = (time) => time.toISOString().replace(/(:00)?\.\d+Z$/, "");
  const toUtc = (text) => {
    const time = new Date(text);
    return isNaN(time) ? text : isoOf(time);
  };
  const toLocal = (text) => {
    const time = new Date(`${text}Z`);
    return isNaN(time) ? text : isoOf(new Date(time - time.getTimezoneOffset() * 60_000));
  };

  /** Display a time that is given in UTC. An incomplete time in the field isn't replaced by "". */
  const showTime = (field, utc) => {
    const text = toLocal(utc);
    if (field.value !== text) field.value = text;
    times.set(field, { shown: field.value, utc });
  };

  /** Convert the times in new fields. */
  const showTimes = () => {
    for (const field of fields()) if (isTime(field) && !times.has(field)) showTime(field, field.value);
  };

  /** The text of a field for the server */
  const textOf = (field) => {
    if (!isTime(field)) return field.value;
    const { shown, utc } = times.get(field) ?? {};
    return field.value === shown ? utc : toUtc(field.value);
  };

  /** The current content of a field */
  const contentOf = (field) => isBox(field) ? String(field.checked)
    : field.options ? valuesOf([...field.selectedOptions]) : textOf(field);

  /** The initial content of a field in the last version from the server */
  const contentOfNew = (field) => {
    // For a hidden field, this is the attribute in the last version from the server. The value of a
    // field that was added by a script isn't changed.
    if (field.type === "hidden") return given.has(field) ? (given.get(field).getAttribute("value") ?? "") : field.value;
    if (isBox(field)) return String(field.defaultChecked);
    if (field.options) {
      const options = [...field.options], marked = options.filter((option) => option.defaultSelected);
      if (field.multiple) return valuesOf(marked);
      if (marked.length) return valuesOf(marked.slice(-1));
      return valuesOf(field.size > 1 ? [] : options.filter((option) => !option.disabled).slice(0, 1));
    }
    if (field.localName === "textarea" || field.value === field.defaultValue) return field.defaultValue;
    // The value of a number or a colour can be normalised by the browser.
    const other = field.cloneNode();
    other.value = field.defaultValue;
    return other.value;
  };

  /**
   * The content of the field according to the attributes from the server. The radio buttons in a
   * group are treated as one field.
   */
  const givenTo = (field) => {
    if (field.type === "radio") return valuesOf(together(field).filter((one) => one.defaultChecked));
    if (field.type === "checkbox") return String(field.defaultChecked);
    return field.options ? valuesOf([...field.options].filter((option) => option.defaultSelected)) : field.defaultValue;
  };

  const put = (field, content) => {
    if (content === contentOf(field)) return;
    if (isBox(field)) field.checked = content === "true";
    else if (field.options) for (const option of field.options) option.selected = JSON.parse(content).includes(option.value);
    else if (isTime(field)) showTime(field, content);
    else field.value = content;
    // Otherwise, the `change` event when somebody leaves the field would be treated as a change by
    // this person.
    if (reported.has(field)) reported.set(field, contentOf(field));
  };

  /**
   * Display the content from the server. An `<input>` without a `value` isn't changed, because its
   * content is only known in the browser.
   */
  const showGiven = (field) => {
    if (field.localName !== "input" || isBox(field) || field.hasAttribute("value")) put(field, contentOfNew(field));
  };

  const noteOf = (field) => ({
    name: field.name, type: field.type, value: isBox(field) && field.value, given: givenTo(field), content: contentOf(field),
  });

  /**
   * Set the content of a field after an update. `before` is the description of the field before the
   * update, if it already existed. The update can be older than a change by this person, because
   * the response to an event may only arrive after the next change. Without a `phx-change`, a
   * change is only sent to the server when the form is submitted. Until then, the content is only
   * replaced if the content from the server has changed.
   *
   * A hidden field can contain information about the other fields in the element around it, such as
   * the version of the text that this person has edited. It therefore isn't updated while one of
   * them is in `open`, the list of fields with a change to which the server hasn't responded.
   */
  const settle = (field, before, isAnswer, open) => {
    if (!before) return isAnswer && own.add(field);
    const after = noteOf(field), isHidden = field.type === "hidden";
    // In a list without keys, a checkbox may now belong to another row.
    const isSameField = ["name", "type", "value"].every((what) => before[what] === after[what]);
    const isSame = isSameField && before.given === after.given;
    if (unanswered.has(field) && !isHidden && (isSame || (isSameField && bound(field, "change")))) {
      const isThere = !field.options || JSON.parse(before.content).every((value) => [...field.options].some((option) => option.value === value));
      return isThere ? put(field, before.content) : showGiven(field);
    }
    if (!isSame) for (const one of together(field)) isSameField && isAnswer ? own.add(one) : own.delete(one);
    if (isHidden && isSameField && open.some((one) => field.parentElement.contains(one))) return put(field, before.content);
    // While somebody is typing in a text field, the content is only replaced if it was the content
    // from the server.
    if (typed.has(field) && field === document.activeElement && before.content !== before.given) return;
    showGiven(field);
  };

  /**
   * Called after the response to an event that contained the content of these fields. If a form was
   * submitted, the content from the server is then also displayed in the focused field, unless this
   * person has gone on typing.
   */
  const answered = ({ about, until, isSubmit }) => {
    for (const field of about) {
      if (unanswered.get(field) <= until) unanswered.delete(field);
      if (isSubmit && !unanswered.has(field)) typed.delete(field);
    }
  };

  // Events

  /**
   * The element with the attribute for this kind of event: the target, or the nearest element
   * around it
   */
  const bound = (target, what) => {
    const element = target.closest?.(`[phx-${what}]`);
    return element && root.contains(element) ? element : null;
  };

  /** The `phx-value-…` attributes of an element */
  const extras = (element) => element.getAttributeNames().filter((name) => name.startsWith("phx-value-"))
    .map((name) => [name.slice("phx-value-".length), element.getAttribute(name)]);

  /** The names and values of the fields in a form, and of the button that was pressed */
  const textsOf = (form, button) => textsIn(new FormData(form, button));

  /**
   * The same, and the names of the fields with a change to which the server hasn't responded, in
   * the order of these changes. The values of the other fields can be older than those on the
   * server.
   */
  const contentOfForm = (form, button) => {
    const changed = fieldsOf(form).filter((field) => unanswered.get(field) && bound(field, "change") === form)
      .sort((one, other) => unanswered.get(one) - unanswered.get(other)).map((field) => field.getAttribute("name") ?? "");
    return [...textsOf(form, button), ...[...new Set(changed)].map((name) => ["_target", name])];
  };

  /** The same for a single field, as if it was in a form */
  const textsOfField = (field) => {
    if (!field.name || field.type === "file" || (isBox(field) && !field.checked)) return [];
    return (field.options ? [...field.selectedOptions] : [field]).map((one) => [field.name, textOf(one)]);
  };

  // Files can't be sent in an event.
  const textsIn = (pairs) => [...pairs].filter(([, text]) => !(text instanceof Blob));

  // `encodeURIComponent` would also be correct for the complete text, but in most languages, the
  // result is three times as long.
  const escaped = (text) => String(text).replace(/[%&+=?]/g, encodeURIComponent);

  /**
   * Send an event to the server. `about` contains the fields whose content is part of the event,
   * and `form` is the form that is included completely. Without a connection, the event is queued
   * for up to ten seconds.
   */
  const send = (name, texts, { about = [], button, ...more } = {}) => {
    if (busy.has(button)) return;
    const event = { about, button, until: changes, focus: document.activeElement, ...more,
      words: `${escaped(name)}?${texts.map((pair) => pair.map(escaped).join("=")).join("&")}` };
    if (button?.hasAttribute("phx-disable-with")) hold(button);
    if (isConnected) return post(event);
    waiting.push(event);
    event.timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(event), 1);
      release(button);
    }, 10_000);
  };

  /**
   * Buttons with an event to which the server hasn't responded, and their original content. They
   * aren't `disabled`, because the focus would then be lost.
   */
  const busy = new Map();
  const hold = (button) => {
    busy.set(button, [...button.childNodes]);
    button.replaceChildren(button.getAttribute("phx-disable-with"));
    button.setAttribute("aria-disabled", "true");
  };
  const release = (button) => {
    if (!busy.has(button)) return;
    button.replaceChildren(...busy.get(button));
    button.removeAttribute("aria-disabled");
    busy.delete(button);
  };

  /**
   * Send the content of a form with a `phx-change`, or of a single field with an attribute of its
   * own.
   */
  const sendChange = (element, texts, target) => {
    const form = element.localName === "form" ? element : null;
    send(element.getAttribute("phx-change"), [...extras(element), ...texts], { about: form ? fieldsOf(form) : together(target), form, isChange: true });
  };

  /**
   * Changes that are sent after a pause in typing: for each field, the timer and the function for
   * sending the change
   */
  const pending = new Map();
  const dropPending = (field) => {
    clearTimeout(pending.get(field)?.timer);
    pending.delete(field);
  };

  const changed = (field) => {
    changes += 1;
    for (const one of together(field)) {
      unanswered.set(one, changes);
      own.add(one);
    }
    const element = bound(field, "change");
    if (!element) return;
    const report = () => {
      dropPending(field);
      if (!element.isConnected) return;
      if (element.localName === "form") {
        // The other changes that are waiting are also part of this event.
        for (const one of pending.keys()) if (bound(one, "change") === element) dropPending(one);
        return sendChange(element, contentOfForm(element));
      }
      const texts = field.form ? textsOf(field.form) : textsOfField(field);
      sendChange(element, [...texts, ["_target", field.getAttribute("name") ?? ""]], field);
    };
    dropPending(field);
    const pause = Number(field.closest("[phx-debounce]")?.getAttribute("phx-debounce"));
    if (pause) pending.set(field, { report, timer: setTimeout(report, pause) });
    else report();
  };

  const listen = () => {
    root.addEventListener("click", (event) => {
      const element = bound(event.target, "click");
      if (!element) return;
      event.preventDefault();
      send(element.getAttribute("phx-click"), extras(element), { button: element });
    });

    root.addEventListener("submit", (event) => {
      const form = bound(event.target, "submit"), button = event.submitter;
      if (!form) return;
      event.preventDefault();
      if (busy.has(button)) return;
      // The value of an incomplete date, time or number is "", so it would be lost.
      if (!button?.formNoValidate && fieldsOf(form).some((field) => field.validity.badInput && !field.reportValidity())) return;
      // These changes are also part of the form.
      for (const field of pending.keys()) if (field.form === form) dropPending(field);
      send(form.getAttribute("phx-submit"), [...extras(form), ...contentOfForm(form, button)], { about: fieldsOf(form), form, button, isSubmit: true });
    });

    // This event is triggered for each `new FormData(form)`, and when a form is submitted by the
    // browser.
    root.addEventListener("formdata", ({ target, formData }) => {
      const active = fieldsOf(target).filter((field) => !field.matches(":disabled"));
      for (const name of new Set(active.filter(isTime).map((field) => field.name))) {
        formData.delete(name);
        for (const pair of active.filter((field) => field.name === name).flatMap(textsOfField)) formData.append(...pair);
      }
    });

    root.addEventListener("input", ({ target }) => {
      if (isTypedIn(target)) typed.add(target);
      reported.set(target, contentOf(target));
      changed(target);
    });

    // There is an `input` event for each change, and also a `change` event when somebody has
    // selected something or left the field. A script may only trigger the second one.
    root.addEventListener("change", ({ target }) => {
      if (!reported.has(target) || reported.get(target) !== contentOf(target)) changed(target);
    });

    const tell = (what, { target }, more = []) => {
      const element = bound(target, what), name = target.getAttribute("name");
      // With a `phx-change`, the text is sent in that event.
      const about = bound(target, "change") ? [] : [target];
      if (element) send(element.getAttribute(`phx-${what}`), [...extras(element), ...textsOfField(target), ...(name ? [["_target", name]] : []), ...more], { about });
    };

    root.addEventListener("focusin", (event) => isDrawing || tell("focus", event));

    // A field isn't updated while somebody is typing. The text from the server, such as one without
    // spaces at the start and end, is therefore only displayed after they have left the field.
    root.addEventListener("focusout", (event) => {
      if (isDrawing) return;
      const { target } = event;
      pending.get(target)?.report();
      tell("blur", event);
      if (typed.delete(target) && !unanswered.has(target) && !target.closest(ignored)) showGiven(target);
    });

    root.addEventListener("keydown", (event) => tell("keydown", event, [["key", event.key]]));
    addEventListener("keydown", ({ key }) => {
      for (const element of root.querySelectorAll("[phx-window-keydown]"))
        send(element.getAttribute("phx-window-keydown"), [...extras(element), ["key", key]]);
    });

    // There is only a `click` event if the same element is under the pointer when it's pressed and
    // when it's released. On a touchscreen, the event is triggered shortly after the release.
    const pressable = "a, button, input:not([type=range]), label, summary, [phx-click]";
    const hearIn = (time) => {
      if (!held) return;
      clearTimeout(releasing);
      releasing = setTimeout(hearHeld, time);
    };
    addEventListener("pointerdown", ({ target }) => {
      if (!root.contains(target) || !target.closest(pressable)) return;
      held ??= [];
      hearIn(1000);
    }, { capture: true });
    for (const [type, time] of [["pointerup", 50], ["pointercancel", 50], ["click", 0]]) addEventListener(type, () => hearIn(time), { capture: true });

    addEventListener("beforeunload", (event) => {
      const isOpen = (form) => isUnsaved(form) || fieldsOf(form).some((field) => unanswered.has(field));
      if ([...root.querySelectorAll("form[phx-unsaved]")].some(isOpen)) event.preventDefault();
    });
  };

  /** Whether there are unsaved changes in a form, according to the server */
  const isUnsaved = (form) => form.getAttribute("phx-unsaved") === "yes";

  /**
   * After a reload, or when somebody returns to a page, the content of the fields may have been
   * restored by the browser. It can then be older than that on the server.
   */
  const isRestored = performance.getEntriesByType("navigation")[0]?.type !== "navigate";

  /** Send the changes that were made before this script was started. */
  const takeEarly = () => {
    if (isRestored) return;
    for (const field of fields()) {
      // When a radio button is selected, another one is deselected, for which there is no event in
      // browsers.
      if ((field.type !== "radio" || field.checked) && contentOf(field) !== contentOfNew(field))
        field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  // Hooks

  /**
   * All hooks by name. Each script can assign an object with its own hooks to `maratusHooks`, which
   * are added to those of the other scripts.
   */
  const known = { ...globalThis.maratusHooks };
  Object.defineProperty(globalThis, "maratusHooks", {
    configurable: true,
    get: () => known,
    set: (more) => { Object.assign(known, more); },
  });

  /** The hooks on the page, by element */
  const hooks = new Map();

  const call = (hook, what) => {
    try {
      hook[what]?.();
    } catch (error) {
      reportError(error);
    }
  };

  const startHooks = () => {
    for (const el of root.querySelectorAll("[phx-hook]")) {
      if (hooks.has(el)) continue;
      const name = el.getAttribute("phx-hook"), methods = known[name];
      if (!methods) console.warn(`There's no “${name}” in maratusHooks, for`, el);
      const pushEvent = (name, texts) => send(name, textsIn(texts?.[Symbol.iterator] ? texts : Object.entries(texts ?? {})));
      hooks.set(el, Object.assign(Object.create(methods ?? null), { el, pushEvent }));
      call(hooks.get(el), "mounted");
    }
  };

  // The connection

  let socket = null, isConnected = false, isOver = false, tries = 0, retry, silence;
  /** Events to which the server hasn't responded, and those that are waiting for a connection */
  let sent = [];
  const waiting = [];

  /** The messages that are displayed after two seconds without a connection */
  const troubles = {
    disconnected: "The connection was lost. Your input is kept until this page is connected again.",
    waiting: "This page can't be updated at the moment. Your input is kept, and there will be another attempt in a few seconds.",
    refused: "This page can't be updated any more. Copy what you still need, then reload it.",
  };
  const notice = document.createElement("p");
  notice.className = "alert";
  notice.setAttribute("role", "alert");
  let telling;

  const mark = (state) => {
    const { dataset } = document.documentElement;
    if (dataset.live === state) return;
    dataset.live = state;
    clearTimeout(telling);
    if (!troubles[state]) return notice.remove();
    telling = setTimeout(() => {
      notice.textContent = troubles[state];
      document.body.append(notice);
    }, 2000);
  };

  const post = (event) => {
    socket.send(event.words);
    sent.push(event);
  };

  // In the layout, the title can be part of a longer one, for example with the name of the site.
  const aroundTitle = () => {
    const title = root.dataset.title.trim().replace(/\s+/g, " "), whole = document.title, at = title ? whole.indexOf(title) : -1;
    return at < 0 ? ["", ""] : [whole.slice(0, at), whole.slice(at + title.length)];
  };

  const connect = () => {
    clearTimeout(retry);
    clearTimeout(silence);
    socket?.close();
    const address = new URL(location.href), mine = new WebSocket(Object.assign(address, { hash: "" }));
    socket = mine;
    mine.onmessage = ({ data }) => { if (mine === socket) held ? held.push(data) : hear(data); };
    mine.onclose = ({ code }) => { if (mine === socket) lose(code); };
    // If the network has just changed, there may never be a response.
    silence = setTimeout(lose, 30_000);
  };

  /**
   * Messages that arrive while somebody is pressing something. They're handled after the click, or
   * after one second at most, because the element could be moved by an update.
   */
  let held = null, releasing;
  const hearHeld = () => {
    const messages = held, mine = socket;
    held = null;
    for (const data of messages) if (mine === socket) hear(data);
  };

  const hear = (data) => {
    clearTimeout(silence);
    silence = null;
    const { page, note, answer, news, title, go, failed } = data ? JSON.parse(data) : {};
    if (page !== undefined) return arrive(page, note, title);
    // This isn't reset earlier, because after an event that exceeds the limits of the server, each
    // new connection is closed right after the page has arrived.
    tries = 0;
    if (!data) return;
    const event = answer && sent.shift(), isDone = Boolean(answer) && !failed;
    if (event) release(event.button);
    // Otherwise, the input is kept in the fields for the next attempt.
    if (isDone) answered(event);
    for (const [at, gone, come] of answer ?? news) html = html.slice(0, at) + come + html.slice(at + gone);
    if (title !== undefined) document.title = around.join(title);
    // With `autofocus` in the response to a form, the focus can be moved to a field in this form.
    // This is ignored if somebody has already moved the focus.
    const form = isDone && event.isSubmit && event.focus === document.activeElement ? event.form : null;
    draw(isDone);
    form?.querySelector("[autofocus]")?.focus();
    // A dialog is closed after a form in it, unless there is an error in one of the fields.
    if (isDone && event.isSubmit && !event.form.querySelector('[aria-invalid="true"]')) event.form.closest("dialog[open]")?.close();
    if (!sent.length) returnLater = nothing;
    if (go) location.assign(go);
  };

  /**
   * The complete page has arrived. The state on the server is new for each connection, so previous
   * input in forms is missing there.
   */
  const arrive = (page, note, title) => {
    // Somebody else has signed in, or there is another version of this script on the server.
    if (note !== root.dataset.note) return reload();
    isConnected = true;
    const forms = keepForms();
    html = page;
    document.title = around.join(title);
    draw(false);
    sendAgain(forms);
    for (const hook of hooks.values()) call(hook, "reconnected");
    for (const event of waiting.splice(0)) {
      clearTimeout(event.timer);
      post(event);
    }
    if (!sent.length) returnLater = nothing;
    mark("connected");
  };

  /**
   * Keep the input in fields that will be sent to the server, either with the form or in a change
   * that is waiting for the connection. The result contains the forms with their content.
   */
  const keepForms = () => {
    const coming = waiting.filter((event) => event.isChange).flatMap((event) => event.about);
    for (const field of fields()) {
      const element = bound(field, "change");
      if (!element) continue;
      if (!own.has(field) || !(element.localName === "form" || coming.includes(field))) unanswered.delete(field);
      else if (!unanswered.has(field)) unanswered.set(field, 0);
    }
    return [...root.querySelectorAll("form[phx-change]")].map((form) => ({
      form,
      isWhole: isUnsaved(form),
      texts: contentOfForm(form),
      theirs: fieldsOf(form).filter((field) => own.has(field) && bound(field, "change") === form).map((field) => [field, contentOf(field)]),
    }));
  };

  /** Send the input in these forms again if the content on the server is different. */
  const sendAgain = (forms) => {
    for (const { form, isWhole, texts, theirs } of forms) {
      // The complete form is part of an event that is waiting for the connection.
      if (waiting.some((event) => event.form === form)) continue;
      // A line that somebody has added may be missing in the new version, or the options that
      // depend on another choice. The form is then sent as it was before. The same applies if there
      // were unsaved changes according to the server, because one of them can be a removed line.
      const isLost = isWhole || theirs.some(([field, content]) => !field.isConnected || contentOf(field) !== content);
      const isDifferent = theirs.some(([field]) => contentOf(field) !== contentOfNew(field));
      if (form.isConnected && (isLost || isDifferent)) sendChange(form, isLost ? texts : contentOfForm(form));
      else for (const field of fieldsOf(form)) if (bound(field, "change") === form) {
        unanswered.delete(field);
        if (field.type === "hidden") showGiven(field);
      }
    }
  };

  const pauses = [10, 50, 100, 150, 200, 500, 1000, 2000, 5000];

  /**
   * Called at the end of a connection, with the code from the server if there is one: 4000 if the
   * page doesn't exist any more, and 1013 if it can't be displayed at the moment.
   */
  const lose = (code) => {
    const wasConnected = isConnected;
    leave();
    if (wasConnected) for (const hook of hooks.values()) call(hook, "disconnected");
    if (code === 4000) return reload();
    const isLater = code === 1013, pause = pauses[Math.min(tries, pauses.length - 1)];
    tries += 1;
    mark(isLater ? "waiting" : "disconnected");
    // The random factor prevents all browsers from connecting at the same moment.
    retry = setTimeout(connect, isLater ? 2000 + 3000 * Math.random() : pause * (0.85 + 0.3 * Math.random()));
  };

  /**
   * Close the connection. Events without a response aren't sent again, because it isn't known
   * whether they have been handled on the server.
   */
  const leave = () => {
    clearTimeout(silence);
    silence = null;
    socket.close();
    socket = null;
    isConnected = false;
    for (const { button } of sent) release(button);
    sent = [];
    if (held) held = [];
  };

  /** When the browser last started to load another page */
  let leftAt = -Infinity;
  globalThis.navigation?.addEventListener("navigate", ({ destination }) => {
    if (!destination.sameDocument) leftAt = performance.now();
  });

  /**
   * Reload the page, and once more after five seconds if that didn't help. After that, the page
   * isn't reloaded any more, because the same would be repeated endlessly.
   */
  const reload = () => {
    isOver = true;
    if (socket) leave();
    // Another page that is being loaded would be cancelled, such as the one after a form.
    const rest = leftAt + 5000 - performance.now();
    if (rest > 0) {
      mark("connecting");
      return setTimeout(reload, rest);
    }
    // If there are unsaved changes, somebody can also cancel the reload.
    mark("refused");
    const { time, count } = JSON.parse(sessionStorage.getItem("maratus-reload")) ?? {};
    const since = Date.now() - time, isSoon = since >= 0 && since < 5000;
    if (isSoon && count > 1) return;
    setTimeout(() => {
      sessionStorage.setItem("maratus-reload", JSON.stringify({ time: Date.now(), count: isSoon ? count + 1 : 1 }));
      location.reload();
    }, isSoon ? 5000 - since : 0);
  };

  // A connection can be lost without an event, and `close` can then take minutes.
  const ask = () => {
    if (!isConnected) return;
    socket.send("");
    silence ??= setTimeout(lose, 30_000);
  };

  const wake = () => {
    if (isOver) return;
    if (isConnected) return ask();
    tries = 0;
    connect();
  };

  let around;
  const start = () => {
    around = aroundTitle();
    // A restored time is in the time zone of the browser. All others are in UTC, even if they were
    // entered before this script was started, because this is what was displayed next to the field.
    if (isRestored) for (const field of fields()) if (isTime(field)) showTime(field, field.defaultValue);
    showTimes();
    listen();
    startHooks();
    connect();
    takeEarly();
    setInterval(ask, 30_000);
    addEventListener("online", wake);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && wake());
  };

  // The elements of `maratus/times`. The text is in a shadow root, because a changed text in the
  // element itself would be replaced by the next update.

  const displayIn = (element, content) => (element.shadowRoot ?? element.attachShadow({ mode: "open" })).replaceChildren(content);

  customElements.define("local-time", class extends HTMLElement {
    static observedAttributes = ["datetime"];

    connectedCallback() {
      const time = new Date(this.getAttribute("datetime"));
      displayIn(this, isNaN(time) ? document.createElement("slot")
        : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(time));
    }

    attributeChangedCallback() {
      if (this.isConnected) this.connectedCallback();
    }
  });

  customElements.define("local-zone", class extends HTMLElement {
    connectedCallback() {
      const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: "longGeneric" }).formatToParts();
      displayIn(this, parts.find(({ type }) => type === "timeZoneName").value);
    }
  });

  if (root) {
    mark("connecting");
    for (const element of root.querySelectorAll("*")) {
      const version = element.cloneNode();
      // It may already have been opened by somebody.
      version.removeAttribute("open");
      given.set(element, version);
    }
    // By then, the scripts after this one have been run, and the hooks have been defined.
    if (document.readyState === "complete") start();
    else addEventListener("DOMContentLoaded", start, { once: true });
  } else if (document.readyState === "loading") console.error("The <script> element for live.js has to have the attribute `defer`");
}
