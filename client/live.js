// Keeps a live page as the server has it, and tells the server what people do on it. A page's
// layout loads this with `defer`, before its other scripts.
//
// The page connects to its own address. The first message has all of its HTML, and each one
// after that only what's different: from which character on, how many go, and what comes there
// instead, as in {"answer":[[118,6,"Pizza"]]}. Those are the answers to what this page has sent,
// in the same order, or `news` from others. An answer with `failed` says that nothing has come of
// the event. An event looks like the end of an address, as in `add?name=Pizza`. An empty message
// asks whether the other side is still there.
// `maratus/serve` is the server's side of this.
{
  const root = document.getElementById("live");
  const ignored = '[phx-update="ignore"]';
  const isBox = (field) => field.type === "checkbox" || field.type === "radio";
  const isTypedIn = (field) => field.localName === "textarea" || (field.localName === "input" && !isBox(field));

  // What the server has

  /** The HTML of the page as the server has it. */
  let html = "";
  /** For each element, what the server's last version has in its place. */
  const given = new WeakMap();

  /** Remembers that the server has given `node` and what's in it like this. */
  const remember = (node, version) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const inside = version.querySelectorAll("*");
    given.set(node, version);
    node.querySelectorAll("*").forEach((one, at) => given.set(one, inside[at]));
  };

  // Two elements are the same one in two versions of the page if they have the same kind and
  // `phx-key`, or `id`.
  const kindOf = (node) =>
    `${node.nodeName} ${node.getAttribute?.("phx-key") ?? node.getAttribute?.("id") ?? ""}`;

  /** Puts what the server has into an element, and leaves everything there that's the same. Of
   *  several without a key, it takes the one at the same place, or else the first. */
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
      // This keeps the focus and the scrolling, and Safari doesn't have it yet.
      else if (found[at] && parent.moveBefore) parent.moveBefore(node, next);
      else {
        if (!found[at]) remember(node, one);
        parent.insertBefore(node, next);
      }
      if (found[at]) follow(node, one);
    });
  };

  /** Changes the attributes that the server has changed. So what the browser or a script has set
   *  stays, such as the `open` of a `<details>`. */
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
  /** Returns the focus to a field that an update has taken away, if one of the next answers
   *  brings it back. After a new connection, a page starts without the fields that depend on what
   *  somebody has chosen, until its form has an answer. */
  let returnLater = nothing;

  /** Notes who has the focus, and gives a function that returns it after an update. */
  const holdFocus = () => {
    const element = document.activeElement;
    if (!element || element === document.body) return returnLater;
    if (!root.contains(element)) return nothing;
    const id = element.getAttribute("id"), name = (isTypedIn(element) || element.options) && element.getAttribute("name");
    const { selectionStart: from, selectionEnd: to, selectionDirection: way } = element;
    // Asking for these makes the browser lay out the page.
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

  /** Brings the page in line with `html`. */
  const draw = (isAnswer) => {
    isDrawing = true;
    const version = document.createElement("template"), old = [...hooks];
    version.innerHTML = html;
    for (const [, hook] of old) call(hook, "beforeUpdate");
    const returnFocus = holdFocus();
    const before = new Map(fields().map((field) => [field, noteOf(field)]));
    fill(root, version.content);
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

  /** Counts what people change. */
  let changes = 0;
  /** Fields with something that the server hasn't answered yet, and the number of the change. */
  const unanswered = new WeakMap();
  /** Somebody's own fields: those that they have changed, and those that the answer to one of
   *  their events has changed or added. Once news changes one, it isn't theirs any more. */
  const own = new WeakSet();
  /** Fields in which somebody has typed since they came to them. */
  const typed = new WeakSet();
  /** What was in a field when the browser last said `input`, or when an update changed it after
   *  that. */
  const reported = new WeakMap();

  const fields = () => [...root.querySelectorAll("input, select, textarea")];
  const fieldsOf = (form) => fields().filter((field) => field.form === form);

  /** A radio button with the others of its group, or any other field by itself. */
  const together = (field) => field.type !== "radio" || !field.name ? [field]
    : [...root.querySelectorAll(`input[type="radio"][name="${CSS.escape(field.name)}"]`)].filter((one) => one.form === field.form);

  const valuesOf = (options) => JSON.stringify(options.map((option) => option.value));

  /** What's in a field now. */
  const contentOf = (field) => isBox(field) ? String(field.checked)
    : field.options ? valuesOf([...field.selectedOptions]) : field.value;

  /** What would be in it if it was new. */
  const contentOfNew = (field) => {
    // What's in a hidden field is its attribute. One that a script has added is the script's.
    if (field.type === "hidden") return given.has(field) ? (given.get(field).getAttribute("value") ?? "") : field.value;
    if (isBox(field)) return String(field.defaultChecked);
    if (field.options) {
      const options = [...field.options], marked = options.filter((option) => option.defaultSelected);
      if (field.multiple) return valuesOf(marked);
      if (marked.length) return valuesOf(marked.slice(-1));
      return valuesOf(field.size > 1 ? [] : options.filter((option) => !option.disabled).slice(0, 1));
    }
    if (field.localName === "textarea" || field.value === field.defaultValue) return field.defaultValue;
    // A number or a colour can come out differently.
    const other = field.cloneNode();
    other.value = field.defaultValue;
    return other.value;
  };

  /** What the server has put there. The buttons of a group are one field. */
  const givenTo = (field) => {
    if (field.type === "radio") return valuesOf(together(field).filter((one) => one.defaultChecked));
    if (field.type === "checkbox") return String(field.defaultChecked);
    return field.options ? valuesOf([...field.options].filter((option) => option.defaultSelected)) : field.defaultValue;
  };

  const put = (field, content) => {
    if (content === contentOf(field)) return;
    if (isBox(field)) field.checked = content === "true";
    else if (field.options) for (const option of field.options) option.selected = JSON.parse(content).includes(option.value);
    else field.value = content;
    // Otherwise the browser's `change`, when somebody leaves the field, would count as theirs.
    if (reported.has(field)) reported.set(field, contentOf(field));
  };

  /** Shows what the server has. What's in an `<input>` without a `value` belongs to the browser. */
  const showGiven = (field) => {
    if (field.localName !== "input" || isBox(field) || field.hasAttribute("value")) put(field, contentOfNew(field));
  };

  const noteOf = (field) => ({
    name: field.name, type: field.type, value: isBox(field) && field.value, given: givenTo(field), content: contentOf(field),
  });

  /** Decides what's in a field after an update. `before` is a note about it from before that, if
   *  it was there. The update can be older than what somebody has changed, because the answer to
   *  an event arrives after they have gone on. And without a `phx-change`, the server only gets
   *  the change with the form. Until then, the field only changes if the server gives it something
   *  else than before.
   *
   *  A hidden field can say something about the others in the element around it, such as which
   *  version of a text somebody has changed. So it stays as it is while one of these is `open`,
   *  with a change that the server hasn't answered. */
  const settle = (field, before, isAnswer, open) => {
    if (!before) return isAnswer && own.add(field);
    const after = noteOf(field), isHidden = field.type === "hidden";
    // In a list without keys, a box can become the one of another row.
    const isSameField = ["name", "type", "value"].every((what) => before[what] === after[what]);
    const isSame = isSameField && before.given === after.given;
    if (unanswered.has(field) && !isHidden && (isSame || (isSameField && bound(field, "change")))) {
      const isThere = !field.options || JSON.parse(before.content).every((value) => [...field.options].some((option) => option.value === value));
      return isThere ? put(field, before.content) : showGiven(field);
    }
    if (!isSame) for (const one of together(field)) isSameField && isAnswer ? own.add(one) : own.delete(one);
    if (isHidden && isSameField && open.some((one) => field.parentElement.contains(one))) return put(field, before.content);
    // While somebody types, a text only changes if it was the server's.
    if (typed.has(field) && field === document.activeElement && before.content !== before.given) return;
    showGiven(field);
  };

  /** The server has answered an event with what was in these fields when it was sent. After the
   *  answer to a form, the field that somebody is in shows what the server has too, unless they
   *  have gone on typing. */
  const answered = ({ about, until, isSubmit }) => {
    for (const field of about) {
      if (unanswered.get(field) <= until) unanswered.delete(field);
      if (isSubmit && !unanswered.has(field)) typed.delete(field);
    }
  };

  // Events

  /** The element that says what an event means, from where it happened outwards. */
  const bound = (target, what) => {
    const element = target.closest?.(`[phx-${what}]`);
    return element && root.contains(element) ? element : null;
  };

  /** The `phx-value-…` of an element. */
  const extras = (element) => element.getAttributeNames().filter((name) => name.startsWith("phx-value-"))
    .map((name) => [name.slice("phx-value-".length), element.getAttribute(name)]);

  /** The names and texts that a form has, with the button that was pressed. */
  const textsOf = (form, button) => textsIn(new FormData(form, button));

  /** The same, and the names of the fields with a change that the server hasn't answered yet, in
   *  the order of these changes. The other texts can be older than what the server has. */
  const contentOfForm = (form, button) => {
    const changed = fieldsOf(form).filter((field) => unanswered.get(field) && bound(field, "change") === form)
      .sort((one, other) => unanswered.get(one) - unanswered.get(other)).map((field) => field.getAttribute("name") ?? "");
    return [...textsOf(form, button), ...[...new Set(changed)].map((name) => ["_target", name])];
  };

  /** The same for one field, as if it was in a form. */
  const textsOfField = (field) => {
    if (!field.name || field.type === "file" || (isBox(field) && !field.checked)) return [];
    return (field.options ? [...field.selectedOptions] : [field]).map((one) => [field.name, one.value]);
  };

  // Files don't fit in an event.
  const textsIn = (pairs) => [...pairs].filter(([, text]) => !(text instanceof Blob));

  // It could also be `encodeURIComponent`, but that makes most languages three times as long.
  const escaped = (text) => String(text).replace(/[%&+=?]/g, encodeURIComponent);

  /** Tells the server about something. `about` are the fields that it gets the content of, and
   *  `form` is the one that's in it as a whole. Without a connection, it waits for one for ten
   *  seconds. */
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

  /** Buttons that wait for an answer, and what was in them. They aren't `disabled`, because that
   *  would take the focus away. */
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

  /** Sends all of a form with a `phx-change`, or what's in one field that has its own. */
  const sendChange = (element, texts, target) => {
    const form = element.localName === "form" ? element : null;
    send(element.getAttribute("phx-change"), [...extras(element), ...texts], { about: form ? fieldsOf(form) : together(target), form, isChange: true });
  };

  /** Changes that wait until nobody has typed for a while: what sends them, by their field. */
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
      if (element.localName === "form") return sendChange(element, contentOfForm(element));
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
      // The form has these changes too.
      for (const field of pending.keys()) if (field.form === form) dropPending(field);
      send(form.getAttribute("phx-submit"), [...extras(form), ...contentOfForm(form, button)], { about: fieldsOf(form), form, button, isSubmit: true });
    });

    root.addEventListener("input", ({ target }) => {
      if (isTypedIn(target)) typed.add(target);
      reported.set(target, contentOf(target));
      changed(target);
    });

    // Browsers say `input` for each change, and `change` as well when somebody has chosen
    // something or left the field. A script may only do the second.
    root.addEventListener("change", ({ target }) => {
      if (!reported.has(target) || reported.get(target) !== contentOf(target)) changed(target);
    });

    const tell = (what, { target }, more = []) => {
      const element = bound(target, what), name = target.getAttribute("name");
      // With a `phx-change`, the server gets the text with that event.
      const about = bound(target, "change") ? [] : [target];
      if (element) send(element.getAttribute(`phx-${what}`), [...extras(element), ...textsOfField(target), ...(name ? [["_target", name]] : []), ...more], { about });
    };

    root.addEventListener("focusin", (event) => isDrawing || tell("focus", event));

    // While somebody types, a field doesn't change. So the server's text, such as one without the
    // spaces around it, is only there once they have left.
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

    // A click needs the same element under the pointer when it's pressed and when it's released.
    // On a touchscreen, it comes a little after the release.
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

  /** Whether the server says that a form has something that isn't saved. */
  const isUnsaved = (form) => form.getAttribute("phx-unsaved") === "yes";

  /** Somebody can change a field before this script is there. After a reload, or when they come
   *  back to a page, the browser may have put back what was in it then, and that can be older than
   *  what the server has. */
  const takeEarly = () => {
    if (performance.getEntriesByType("navigation")[0]?.type !== "navigate") return;
    for (const field of fields()) {
      // Choosing a radio button changes another one too, and browsers only report the first.
      if ((field.type !== "radio" || field.checked) && contentOf(field) !== contentOfNew(field))
        field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  // Hooks

  /** The scripts of the application, by their element. */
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
      const name = el.getAttribute("phx-hook"), methods = globalThis.maratusHooks?.[name];
      if (!methods) console.warn(`There's no “${name}” in maratusHooks, for`, el);
      const pushEvent = (name, texts) => send(name, textsIn(texts?.[Symbol.iterator] ? texts : Object.entries(texts ?? {})));
      hooks.set(el, Object.assign(Object.create(methods ?? null), { el, pushEvent }));
      call(hooks.get(el), "mounted");
    }
  };

  // The connection

  let socket = null, isConnected = false, isOver = false, tries = 0, retry, silence;
  /** Events that the server hasn't answered, and those that wait for a connection. */
  let sent = [];
  const waiting = [];

  /** What the page says after two seconds without a connection. */
  const troubles = {
    disconnected: "The connection is gone. What you type stays here until it's back.",
    waiting: "The server can't show this page at the moment. What you type stays here, and the page tries again in a few seconds.",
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

  // The layout can have more around the title, such as the name of the site.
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
    // If the network has just changed, nobody may ever answer this.
    silence = setTimeout(lose, 30_000);
  };

  /** What the server has said while somebody presses something, because an update could move that
   *  away. It waits for the click, but not longer than a second. */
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
    // Only now, because an event that's too much for the server ends each connection right after
    // the page.
    tries = 0;
    if (!data) return;
    const event = answer && sent.shift(), isDone = Boolean(answer) && !failed;
    if (event) release(event.button);
    // Otherwise the fields keep what somebody has put in them, for the next try.
    if (isDone) answered(event);
    for (const [at, gone, come] of answer ?? news) html = html.slice(0, at) + come + html.slice(at + gone);
    if (title !== undefined) document.title = around.join(title);
    // The answer to a form can say where in it to go on, unless somebody has already done that.
    const form = isDone && event.isSubmit && event.focus === document.activeElement ? event.form : null;
    draw(isDone);
    form?.querySelector("[autofocus]")?.focus();
    if (!sent.length) returnLater = nothing;
    if (go) location.assign(go);
  };

  /** The whole page is there. The server starts it again for each connection, so it hasn't got
   *  what was in the forms before. */
  const arrive = (page, note, title) => {
    // Somebody else has signed in, or the server has another version of this script.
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

  /** A field keeps what somebody has put in it if the server is about to get that, with its form
   *  or with a change that waits for the connection. Gives the forms, with what's in them. */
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

  /** Tells the server what somebody has put in these forms, if it has something else. */
  const sendAgain = (forms) => {
    for (const { form, isWhole, texts, theirs } of forms) {
      // An event that waits for the connection has the whole form.
      if (waiting.some((event) => event.form === form)) continue;
      // The new version may not have a line that somebody has added, or the options that go with
      // another choice. Then the server gets the form as it was, and also if it knew that something
      // in it isn't saved, because that can be a line that somebody has removed.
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

  /** The connection has ended, with one of these codes from the server: 4000 if the page isn't
   *  there any more, and 1013 if it can't be shown at the moment. */
  const lose = (code) => {
    const wasConnected = isConnected;
    leave();
    if (wasConnected) for (const hook of hooks.values()) call(hook, "disconnected");
    if (code === 4000) return reload();
    const isLater = code === 1013, pause = pauses[Math.min(tries, pauses.length - 1)];
    tries += 1;
    mark(isLater ? "waiting" : "disconnected");
    // Not everybody at the same moment
    retry = setTimeout(connect, isLater ? 2000 + 3000 * Math.random() : pause * (0.85 + 0.3 * Math.random()));
  };

  /** Nobody knows whether the server has done what it hasn't answered, so that isn't sent again. */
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

  /** Loads the page again, or once more after five seconds if that didn't help. After that it
   *  stays, because it would do the same without an end. */
  const reload = () => {
    isOver = true;
    if (socket) leave();
    // Somebody can keep the page as well, if it has something that isn't saved.
    mark("refused");
    const { time, count } = JSON.parse(sessionStorage.getItem("maratus-reload")) ?? {};
    const since = Date.now() - time, isSoon = since >= 0 && since < 5000;
    if (isSoon && count > 1) return;
    setTimeout(() => {
      sessionStorage.setItem("maratus-reload", JSON.stringify({ time: Date.now(), count: isSoon ? count + 1 : 1 }));
      location.reload();
    }, isSoon ? 5000 - since : 0);
  };

  // A connection can be gone without a word, and then `close` takes minutes to say so.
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
    listen();
    startHooks();
    connect();
    takeEarly();
    setInterval(ask, 30_000);
    addEventListener("online", wake);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && wake());
  };

  if (root) {
    mark("connecting");
    for (const element of root.querySelectorAll("*")) {
      const version = element.cloneNode();
      // Somebody may have opened it already.
      version.removeAttribute("open");
      given.set(element, version);
    }
    // The scripts after this one have run by then, and have said what hooks there are.
    if (document.readyState === "complete") start();
    else addEventListener("DOMContentLoaded", start, { once: true });
  } else if (document.readyState === "loading") console.error("live.js needs `defer` in its <script>");
}
