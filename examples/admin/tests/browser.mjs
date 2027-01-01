// Test the admin in Chrome or Firefox, on SQLite and on PostgreSQL: people with different rights on
// the same pages, conflicts, lists and bulk actions, the Markdown editor, and restarts of the
// server.
//
//     maratus postgres run node tests/browser.mjs [WORD]...
//     BROWSER=firefox maratus postgres run node tests/browser.mjs [WORD]...
//
// If there are any words, only the parts with one of them in the name are run.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chrome, whichChrome } from "../../../tests/tools/chrome.mjs";
import { firefox, whichFirefox } from "../../../tests/tools/firefox.mjs";
import { pause } from "./tools/admin.mjs";
import { check, onBoth } from "./tools/parts.mjs";
import { picture } from "./tools/picture.mjs";

const isFirefox = process.env.BROWSER === "firefox";
if (!(isFirefox ? whichFirefox : whichChrome)()) {
  console.log(isFirefox ? "There's no Firefox here. Set FIREFOX to one" : "There's no Chrome here. Set CHROME to one");
  process.exit(77);
}

// Times are displayed in the time zone of the browser. The server is also started with this one, and
// shouldn't be affected by it.
process.env.TZ = "Australia/Sydney";

const connected = () => document.documentElement.dataset.live === "connected";
const shows = (selector, wanted) => document.querySelector(selector)?.innerText.includes(wanted) ?? false;
const value = (selector) => document.querySelector(selector).value;

/** A person with a separate browser. */
async function person(browser, server, account, options) {
  const page = await browser.open(server.address + "/sign-in", options);
  await page.click(`button[value="${account}"]`);
  await page.until(connected);
  return handy(browser, server, page);
}

/** Add the functions for these tests to a page. */
const handy = (browser, server, page, close = page.close) => Object.assign(page, {
  /**
   * Fail if the page is different from the last content that was sent by the server. This is called
   * in the other functions here before a page is left or a button is pressed.
   */
  async agrees() {
    // The select field in a combo box is hidden from screen readers by the script.
    const wrong = (await page.differences()).filter((one) => !/select: (tabindex|aria-hidden) is/.test(one));
    if (wrong.length) throw new Error(`${await page.run(() => location.href)} isn't what the server sent:\n${wrong.slice(0, 5).join("\n")}`);
  },
  async visit(path) {
    await page.agrees();
    await page.go(server.address + path);
    await page.until(connected);
    // Updates only arrive after the response to the join.
    await pause(50);
  },
  /** Open another window of the same person. */
  async another(path) {
    const other = handy(browser, server, await browser.open(server.address + path, { beside: page }));
    await other.until(connected);
    await pause(50);
    return other;
  },
  /** Enter a text into a field, as if somebody selected everything and typed. */
  async fill(selector, text) {
    await page.run((selector) => {
      const field = document.querySelector(selector);
      field.focus();
      field.select?.();
    }, selector);
    if (text) await page.type(text);
    else await page.press("Backspace");
  },
  /** Choose an option of a list by its label, as people do. */
  choose: (selector, label) => page.run((selector, label) => {
    const field = document.querySelector(selector), at = [...field.options].findIndex((one) => one.label === label);
    if (at < 0) throw new Error(`${selector} has no option ${label}`);
    field.selectedIndex = at;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }, selector, label),
  /** Choose an option of a combo box by typing its label. */
  async pick(selector, label) {
    await page.run((selector) => document.querySelector(selector).closest("combo-box").querySelector("[role=combobox]").focus(), selector);
    await page.type(label);
    await page.press("Enter");
  },
  /** Press the first button with a label that starts like this. */
  async push(label) {
    await page.agrees();
    await page.run((label) => {
      // In Firefox, nothing on a new page is visible until the layout is computed.
      document.body.getBoundingClientRect();
      const button = [...document.querySelectorAll("main button")].find((one) => one.checkVisibility() && !one.classList.contains("unseen") && one.textContent.startsWith(label));
      if (!button) throw new Error(`there's no button ${label}`);
      button.focus();
      button.click();
    }, label);
  },
  says: (selector, text) => page.until(shows, { given: [selector, text] }),
  async close() {
    await page.agrees();
    await close();
  },
  /**
   * Save a form, and wait for the next page. In Firefox, there are no line breaks in the text until
   * the styles are loaded.
   */
  async save() {
    await page.push("Save");
    await page.says(".notices", "Saved.");
    await page.until(connected);
  },
});

const parts = {
  async "a form"(browser, server, name) {
    const edda = await person(browser, server, 2);
    await edda.visit("/people/1/edit");
    await edda.fill("#f-name", "");
    await edda.press("Tab");
    await edda.says(".field .problem", "Fill this in");
    check(`${name}: an error is displayed when the focus leaves a field`, true);
    // The error is displayed above Save, so the button moves down.
    await edda.fill("#f-email", "not an address");
    await edda.click("button.main", { hold: 300 });
    await edda.until(() => document.activeElement.id === "f-name");
    check(`${name}: after an error, the first field with an error has the focus`, await edda.run(() => document.querySelectorAll("[aria-invalid=true]").length === 2 && document.querySelectorAll(".problems li").length === 2));
    check(`${name}: after an error, the text that was entered is preserved`, await edda.run(value, "#f-email") === "not an address");
    await edda.fill("#f-name", "Greta Lind");
    await edda.fill("#f-email", "greta@example.org");
    await edda.until(() => !document.querySelector("[aria-invalid=true]"));
    await edda.press("Enter");
    await edda.until(() => location.pathname === "/people/1" && document.documentElement.dataset.live === "connected");
    await edda.says(".notices", "Saved.");
    check(`${name}: after Enter, the form is saved, and the page of the row is displayed with a message`, await edda.run(shows, "h1", "Greta Lind"));
    check(`${name}: the message is removed from the address`, await edda.run(() => location.search === ""));
    check(`${name}: no errors in the console`, edda.problems.length === 0, edda.problems.join("\n"));
    await edda.close();
  },

  async "two people"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    await Promise.all([edda.visit("/people/3/edit"), ada.visit("/people/3/edit")]);
    await edda.fill("#f-job", "Principal Fellow");
    await ada.fill("#f-name", "Ines M. Duarte");
    const [took] = await Promise.all([edda.until((wanted) => document.querySelector("#f-name").value === wanted, { given: ["Ines M. Duarte"] }), ada.save()]);
    check(`${name}: the change of the other person is displayed in an unchanged field`, took < 1000, took);
    check(`${name}: the text and the focus of a changed field are preserved`, await edda.run(() => document.activeElement.id === "f-job" && document.activeElement.value === "Principal Fellow"));
    await edda.says(".notices", "Somebody else has just changed this");
    await edda.push("Save");
    await edda.says("h1", "Ines M. Duarte");
    await edda.says(".facts", "Principal Fellow");
    check(`${name}: both changes are saved`, true);

    await Promise.all([edda.visit("/people/3/edit"), ada.visit("/people/3/edit")]);
    await edda.fill("#f-job", "What Edda wants");
    await ada.fill("#f-job", "What Ada wants");
    await ada.save();
    await edda.says(".theirs", "What Ada wants");
    check(`${name}: two changes to one field: both texts are shown`, await edda.run(value, "#f-job") === "What Edda wants");
    await edda.push("Save");
    await edda.says(".notices", "This isn't saved yet");
    check(`${name}: saving fails until one of them is chosen`, await edda.run(() => location.pathname.endsWith("/edit")));
    check(`${name}: the focus is on that choice`, await edda.run(() => document.activeElement === document.querySelector(".theirs button")));
    await edda.push("Keep mine");
    await edda.until(() => !document.querySelector(".theirs") && document.activeElement.id === "f-job");
    await edda.push("Save");
    await edda.says(".facts", "What Edda wants");
    check(`${name}: after Keep mine, saving works`, true);
    await edda.close();
    await ada.close();
  },

  // On these days, the time in Sydney is 10 hours ahead of UTC.
  async "a time"(browser, server, name) {
    const saved = () => server.sql(`SELECT ${name === "SQLite" ? "datetime(closes_at / 1000000, 'unixepoch')" : "to_char(closes_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')"} FROM event WHERE id = 1`)[0][0];
    const enter = (page, text) => page.run((text) => {
      const field = document.querySelector("#f-closes_at");
      field.focus();
      field.value = text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }, text);
    const isThere = (text) => document.querySelector("#f-closes_at").value === text;
    const shown = (selector) => document.querySelector(`${selector} local-time`).shadowRoot.textContent;
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    await Promise.all([edda.visit("/events/1/edit"), ada.visit("/events/1/edit")]);
    check(`${name}: a time is in the time zone of the browser, and stored in UTC`, await edda.run(isThere, "2027-06-11T17:00") && saved() === "2027-06-11 07:00:00", [await edda.run(value, "#f-closes_at"), saved()].join());
    const zone = await edda.run(() => document.querySelector("#f-closes_at-zone local-zone").shadowRoot.textContent);
    check(`${name}: the name of the time zone is displayed next to the field`, zone === "Australian Eastern Time", zone);

    await edda.fill("#f-place", "Hobart");
    await enter(ada, "2027-06-12T09:15");
    await ada.save();
    check(`${name}: the time that was entered is stored in UTC`, saved() === "2027-06-11 23:15:00", saved());
    check(`${name}: a time on the page of a row is in the time zone of the browser`, /12.*9:15/.test(await ada.run(shown, ".facts")), await ada.run(shown, ".facts"));
    await edda.until(isThere, { given: ["2027-06-12T09:15"] });
    check(`${name}: a new time from another person is displayed in an unchanged field`, true);
    await edda.save();
    check(`${name}: a time that hasn't been changed stays the same`, saved() === "2027-06-11 23:15:00", saved());

    await Promise.all([edda.visit("/events/1/edit"), ada.visit("/events/1/edit")]);
    await Promise.all([enter(edda, "2027-06-14T10:00"), enter(ada, "2027-06-13T08:45")]);
    await ada.save();
    await edda.says(".theirs", "This is saved as");
    check(`${name}: with two different times, both are displayed`, await edda.run(isThere, "2027-06-14T10:00") && /13.*8:45/.test(await edda.run(shown, ".theirs")), await edda.run(shown, ".theirs"));
    await edda.push("Use theirs");
    await edda.until(isThere, { given: ["2027-06-13T08:45"] });
    check(`${name}: after Use theirs, the field contains that time`, true);

    await edda.visit("/events/new");
    await edda.fill("#f-title", "A walk");
    await edda.run(() => document.querySelector("#f-closes_at").focus());
    for (const digit of "05") await edda.press(digit);
    const incomplete = () => document.querySelector("#f-closes_at").validity.badInput;
    await edda.until(incomplete);
    await edda.click("button.main");
    await pause(300);
    check(`${name}: a form with an incomplete time isn't saved`, await edda.run(incomplete) && await edda.run(() => location.pathname === "/events/new" && document.activeElement.id === "f-closes_at"));
    check(`${name}: no errors in the console`, edda.problems.length + ada.problems.length === 0, [...edda.problems, ...ada.problems].join("\n"));
    await Promise.all([edda.close(), ada.close()]);
  },

  async "an author who is hidden in the meantime"(browser, server, name) {
    const [[paper, author]] = server.sql("SELECT publication.id AS paper, person.id AS author FROM publication JOIN authorship ON authorship.publication_id = publication.id JOIN person ON person.id = authorship.person_id"
      + " WHERE publication.owner_id = 2 AND person.owner_id = 3 AND person.state = 'published' ORDER BY publication.id, person.id LIMIT 1");
    const saved = () => server.sql(`SELECT person.name FROM authorship JOIN person ON person.id = authorship.person_id WHERE authorship.publication_id = ${paper} ORDER BY authorship.position`).map(([one]) => one).join();
    const [edda, eno] = await Promise.all([person(browser, server, 2), person(browser, server, 3)]);
    await Promise.all([edda.visit(`/publications/${paper}/edit`), eno.visit(`/people/${author}`)]);
    const shown = () => edda.run(() => [...document.querySelectorAll("#f-authors li > span")].map((one) => one.textContent).join());
    const before = saved(), hidden = await eno.run(() => document.querySelector("h1").textContent);
    const added = await edda.run(() => [...document.querySelector("#f-authors-add").options].at(-1).label);
    await edda.pick("#f-authors-add", added);
    await edda.says("#f-authors ol", added);
    await eno.push("Back to draft");
    await edda.until((hidden) => !document.querySelector("#f-authors").textContent.includes(hidden), { given: [hidden] });
    const left = await shown();
    check(`${name}: an author who is hidden in the meantime is removed from an open form, and an added one isn't`, left === [...before.split(",").filter((one) => one !== hidden), added].join(), left);
    await edda.save();
    check(`${name}: after saving, the hidden author is still in the same position`, saved() === `${before},${added}`, saved());
    await eno.push("Publish");
    await eno.says(".notices", "Published.");
    await edda.visit(`/publications/${paper}/edit`);
    await edda.click("#f-authors li:last-child button[value^='drop:']");
    await edda.until((before) => [...document.querySelectorAll("#f-authors li > span")].map((one) => one.textContent).join() === before && document.activeElement.closest("combo-box")?.contains(document.querySelector("#f-authors-add")), { given: [before] });
    await edda.save();
    await Promise.all([edda.close(), eno.close()]);
  },

  async "the keyboard"(browser, server, name) {
    const edda = handy(browser, server, await browser.open(server.address + "/sign-in")), hidden = new Set();
    /** Press Tab until this element has the focus, and record where the focus isn't visible. */
    const tabTo = async (selector) => {
      for (let i = 0; i < 80; i++) {
        await edda.press("Tab");
        const { here, seen, what } = await edda.run((selector) => {
          const one = document.activeElement, { outlineStyle } = getComputedStyle(one), { width, height } = one.getBoundingClientRect();
          // In a date field, Chrome displays a separate outline for the calendar button.
          const isButton = one.type === "date" && !one.matches(":focus-visible");
          return { here: one.matches(selector), seen: isButton || (outlineStyle !== "none" && width > 1 && height > 1), what: one.outerHTML.slice(0, 80) };
        }, selector);
        if (!seen) hidden.add(what);
        if (here) return;
      }
      throw new Error(`Tab doesn't lead to ${selector}`);
    };
    const enter = async (selector, path) => {
      await tabTo(selector);
      await edda.press("Enter");
      await edda.until((path) => location.pathname === path && document.documentElement.dataset.live === "connected", { given: [path] });
      await pause(50);
    };
    await enter('button[value="2"]', "/people");
    await enter('a[href="/people/6"]', "/people/6");
    await enter('a[href="/people/6/edit"]', "/people/6/edit");
    await tabTo("#f-name");
    await edda.press("Backspace");
    await tabTo("#f-job");
    await edda.type("Reader");
    await tabTo("main button.main");
    await edda.press("Enter");
    await edda.until(() => document.activeElement.id === "f-name" && document.activeElement.getAttribute("aria-invalid") === "true");
    check(`${name}: after an error, the focus is on the field, and the problem is in the title`, (await edda.run(() => document.title)).startsWith("Problem: This isn't saved yet"), await edda.run(() => document.title));
    await edda.type("Kofi A. Asante");
    await edda.press("Enter");
    await edda.says("h1", "Kofi A. Asante");
    await edda.until(connected);
    check(`${name}: somebody can sign in, find a person and change them without a mouse`, await edda.run(() => document.querySelector(".facts").innerText.includes("Reader") && document.title === "Saved. Kofi A. Asante · People · Admin"), await edda.run(() => document.title));

    await edda.visit("/publications/4/edit");
    const authors = () => edda.run(() => [...document.querySelectorAll("#f-authors li > span")].map((one) => one.textContent).join());
    const before = (await authors()).split(","), at = () => edda.run(() => [document.activeElement.firstChild.textContent, document.activeElement.closest("li")?.innerText.split("\n")[0], document.activeElement.getAttribute("aria-disabled")].join());
    await tabTo("#f-authors li:first-child button[value^='lower:']");
    for (const [order, disabled] of [[[1, 0, 2], "false"], [[1, 2, 0], "true"], [[1, 2, 0], "true"]]) {
      await edda.press("Enter");
      await edda.until((wanted) => [...document.querySelectorAll("#f-authors li > span")].map((one) => one.textContent).join() === wanted, { given: [order.map((i) => before[i]).join()] });
      await pause(50);
      const now = await at();
      check(`${name}: an author is moved with Down, and the button still has the focus`, now === `Down,${before[0]},${disabled}`, now);
    }
    await edda.save();
    check(`${name}: the new order is saved`, (await edda.run(() => document.querySelector("main").innerText)).replaceAll("\n", ",").includes([before[1], before[2], before[0]].join()));
    check(`${name}: the focus can be seen everywhere`, hidden.size === 0, [...hidden].join("\n"));
    check(`${name}: no errors in the console`, edda.problems.length === 0, edda.problems.join("\n"));
    await edda.close();
  },

  async "changes at the same time"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    /** Ada's form with this text, ready to be saved. */
    const ready = async (row, field, text) => {
      await ada.visit(`/people/${row}/edit`);
      await ada.fill(field, text);
      await pause(400);
    };
    const told = () => document.querySelector(".notices").innerText.includes("Somebody else has just changed this.");

    for (const field of ["#f-job", "#f-biography"]) {
      // Ada's change has to arrive in Edda's browser before Edda's own text is sent, which is 250
      // ms after typing. This isn't always possible on a busy computer, so there are several
      // attempts.
      let [text, theirs, isInTime] = ["", "", false];
      for (let number = 1; !isInTime; number++) {
        theirs = `Ada's ${field} ${number}`;
        await edda.visit("/people/9/edit");
        await ready(9, field, theirs);
        await edda.fill(field, "Edda's");
        const saved = ada.save();
        isInTime = await edda.until(told, { limit: 240 }).then(() => true, (late) => {
          if (number === 10) throw late;
        });
        text = await edda.run(value, field);
        await saved;
      }
      await edda.says(".theirs", theirs);
      check(`${name}: a text that isn't sent yet is preserved when somebody else saves the field (${field})`, text === "Edda's" && await edda.run(value, field) === "Edda's");
      await edda.push("Save");
      await edda.says(".notices", "This isn't saved yet");
      const asked = edda.questions.length;
      await edda.visit("/people");
      check(`${name}: a confirmation is required for leaving a form with unsaved text`, edda.questions.slice(asked).join() === "beforeunload");
    }

    await edda.visit("/people/10/edit");
    const before = await edda.run(value, "#f-job");
    await edda.fill("#f-job", "Something else");
    await edda.fill("#f-job", before);
    await pause(400);
    await ready(10, "#f-job", "Ada's");
    await ada.save();
    await edda.until((wanted) => document.querySelector("#f-job").value === wanted, { given: ["Ada's"] });
    check(`${name}: the text of another person isn't replaced by one that was typed and undone`, await edda.run(() => document.activeElement.id === "f-job" && !document.querySelector(".theirs")));

    await Promise.all([edda.close(), ada.close()]);
  },

  async "lists"(browser, server, name) {
    const [edda, ada, vera] = await Promise.all([person(browser, server, 2), person(browser, server, 4), person(browser, server, 1)]);
    await Promise.all([edda.visit("/people"), ada.visit("/people"), vera.visit("/people")]);
    check(`${name}: a viewer can't see drafts, checkboxes or buttons`, await vera.run(() => document.querySelectorAll("tbody tr").length > 0 && document.querySelectorAll("[data-option=draft], main table button, .bar, .tick, main .button").length === 0));
    check(`${name}: a viewer can't see columns, filters or tabs without information`, await vera.run(() => !document.querySelector("main").innerText.includes("Owner") && !document.querySelector(".tabs")));
    const tick = (page, row) => page.run((row) => document.querySelector(`#row-${row} input[type=checkbox]`).click(), row);
    await tick(edda, 4);
    await tick(edda, 5);
    await edda.says(".bar .count", "2 chosen");
    await edda.push("Back to draft");
    await edda.says(".notices", "2");
    await ada.until(() => ["4", "5"].every((row) => document.querySelector(`#row-${row} .option`).dataset.option === "draft"));
    check(`${name}: both rows are changed by a bulk action, also in the other browser`, true);
    await vera.until(() => document.querySelectorAll("tr.gone").length === 2);
    check(`${name}: rows that are drafts now are removed for the viewer`, await vera.run(() => !document.querySelector("main table").innerText.includes("Tomasz")));
    await tick(edda, 4);
    await edda.push("Delete");
    await edda.says("h1", "Delete");
    await edda.push("Cancel");
    await edda.says("h1", "People");
    check(`${name}: a confirmation is required for deleting, and after Cancel, the row is still there and selected`, await edda.run(() => document.querySelector("#row-4 input").checked));
    await Promise.all([edda.close(), ada.close(), vera.close()]);
  },

  // The first talk of an event, and the year of somebody's last publication
  async "calculated fields"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    await Promise.all([edda.visit("/talks/new"), ada.visit("/events")]);
    const [event, persons] = await Promise.all([ada.another("/events/5"), ada.another("/people?sort=-last_published")]);
    const firstTalk = (wanted) => Promise.all([ada, event].map((page) => page.until((wanted) =>
      [...document.querySelectorAll('#row-5 a[href^="/talks/"], .facts a[href^="/talks/"]')].map((one) => one.textContent).join() === wanted, { given: [wanted] })));
    await firstTalk("");
    await edda.fill("#f-title", "Waiting as a method");
    await edda.choose("#f-event_id", "Reading group on patience");
    await edda.click('button.main[value="save"]');
    await edda.says(".notices", "Added.");
    await firstTalk("Waiting as a method");
    check(`${name}: when a row is added, the values that depend on it are updated in an open list and on an open page`, true);
    await edda.click('main a[href$="/delete"]');
    await edda.says("h1", "Delete");
    await edda.until(connected);
    await edda.push("Delete");
    await edda.says(".notices", "Deleted.");
    await firstTalk("");
    check(`${name}: also when it's deleted`, true);

    const [[paper, year, author]] = server.sql("SELECT publication.id, publication.year, authorship.person_id FROM publication JOIN authorship ON authorship.publication_id = publication.id WHERE publication.owner_id = 2 ORDER BY 1, 3 LIMIT 1");
    const publishedIn = async (wanted) => {
      await edda.visit(`/publications/${paper}/edit`);
      await edda.fill("#f-year", String(wanted));
      await edda.save();
    };
    await publishedIn(2199);
    await persons.says(`#row-${author}`, "2199");
    check(`${name}: and when it's changed, in a list that is sorted by the value`, true);
    await publishedIn(year);
    await persons.until((row) => !document.querySelector(row).innerText.includes("2199"), { given: [`#row-${author}`] });
    await Promise.all([edda.close(), event.close(), persons.close()]);
    await ada.close();
  },

  async "the history"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    await Promise.all([edda.visit("/people/new"), ada.visit("/history?action=publish&resource=people")]);
    await edda.fill("#f-name", "Nell Harrow");
    await edda.click('button.main[value="save"]');
    await edda.says(".notices", "Added.");
    const path = await edda.run(() => location.pathname);
    const page = await ada.another(path);
    const change = async (job) => {
      await edda.visit(`${path}/edit`);
      await edda.fill("#f-job", job);
      await edda.save();
      await page.says(".entries > li", job);
    };
    const entries = () => page.run(() => document.querySelectorAll(".entries > li").length);
    for (const job of ["Potter", "Weaver", "Diver", "Baker", "Pilot"]) await change(job);
    check(`${name}: new entries are displayed on an open page, up to five`, (await entries()) === 5, await entries());
    await page.push("Show older entries");
    await page.until(() => document.querySelector(".entries > li:last-child").innerText.includes("Nell Harrow"));
    check(`${name}: older entries are displayed after a click`, (await entries()) === 6, await entries());
    await change("Sailor");
    check(`${name}: and also after the next change`, (await entries()) === 7, await entries());

    await edda.push("Publish");
    await edda.says(".notices", "Published.");
    await ada.says("main", "The list has changed since you opened it");
    await ada.visit("/history?action=publish&resource=people");
    await ada.says("tbody tr", "Nell Harrow");
    await ada.click("tbody tr a");
    await ada.says(".changes", "from Draft to Published");
    await ada.click(`main a[href="${path}"]`);
    await ada.says("h1", "Nell Harrow");
    check(`${name}: an open list of the history is updated, and leads to an entry and to its row`, true);
    await Promise.all([edda.close(), page.close()]);
    await ada.close();
  },

  // Existing elements are changed in an update, so their new values also have to be set.
  async "several changes on one page"(browser, server, name) {
    const edda = await person(browser, server, 2);
    const press = async (label, said) => {
      await edda.push(label);
      await edda.says(".notices", said);
    };
    await edda.visit("/people/7");
    await press("Back to draft", "It's a draft again.");
    await press("Publish", "Published.");
    check(`${name}: a button in the position of another has the right action`, await edda.run(shows, ".facts", "Published"));

    await edda.visit("/people");
    const tick = async () => {
      for (const [count, row] of [8, 9].entries()) {
        await edda.click(`#row-${row} input`);
        await edda.says(".count[role=status]", `${count + 1} chosen`);
      }
    };
    await tick();
    await press("Back to draft", "It's a draft again: 2.");
    await tick();
    await press("Publish", "Published: 2.");
    check(`${name}: the same rows can be changed twice in an open list`, true);

    await edda.visit("/publications/new");
    const kinds = () => [...document.querySelector("#f-kind").options].map((one) => [one.label, one.value]);
    const before = await edda.run(kinds);
    await edda.choose("#f-kind", "Chapter");
    await edda.until(() => ![...document.querySelector("#f-kind").options].some((one) => one.label === "Choose one"));
    check(`${name}: the label of each value is preserved in a list when “Choose one” is removed`, JSON.stringify(before.slice(1)) === JSON.stringify(await edda.run(kinds)) && await edda.run(() => document.querySelector("#f-kind").selectedOptions[0].label === "Chapter"), JSON.stringify(await edda.run(kinds)));
    await edda.fill("#f-title", "One choice after another");
    await edda.fill("#f-year", "2026");
    const authors = await edda.run(() => [...document.querySelector("#f-authors-add").options].slice(2, 5).map((one) => one.label));
    for (const author of authors) {
      await edda.pick("#f-authors-add", author);
      await edda.says("#f-authors ol", author);
    }
    await edda.click("button.main");
    await edda.says(".notices", "Added.");
    const saved = await edda.run(() => document.querySelector("main").innerText);
    check(`${name}: the value with the chosen label is saved`, ["Chapter", ...authors].every((label) => saved.includes(label)), saved);
    await edda.close();
  },

  async "a slow connection"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    const slowly = (page) => page.run(() => {
      line.hear = (_, pass) => setTimeout(pass, 300);
    });
    await edda.visit("/people");
    await slowly(edda);
    const ticked = () => [...document.querySelectorAll("tbody input:checked")].map((one) => one.closest("tr").id).join();
    // The response for each checkbox arrives after the next two are checked.
    for (const row of [10, 11, 12]) {
      await edda.run((row) => document.querySelector(`#row-${row} input`).click(), row);
      await pause(120);
    }
    const seen = [];
    for (let n = 0; n < 10; n++) {
      seen.push((await edda.run(ticked)).split(",").sort().join());
      await pause(50);
    }
    check(`${name}: checkboxes remain checked until the responses arrive`, seen.every((one) => one === "row-10,row-11,row-12"), seen.join(" "));
    await edda.push("Back to draft");
    await edda.says(".notices", "It's a draft again: 3.");
    check(`${name}: after an action, they aren't checked any more`, await edda.run(ticked) === "");
    await edda.run(() => document.querySelector("#row-10 input").click());
    await edda.run(() => document.querySelector("#row-11 input").click());
    await edda.push("Publish");
    await edda.says(".notices", "Published: 2.");
    check(`${name}: an action right after a selection includes it`, true);

    await edda.fill("#search-q", "haddad");
    await edda.press("Tab");
    await ada.visit("/people/12/edit");
    await ada.fill("#f-job", "Head of Workshops");
    await ada.save();
    await edda.says("#row-12", "Head of Workshops");
    check(`${name}: the text of a search that isn't sent yet is preserved in an update`, await edda.run(value, "#search-q") === "haddad");
    await Promise.all([edda.close(), ada.close()]);
  },

  async "a page before the script is loaded"(browser, server, name) {
    const edda = await person(browser, server, 2);
    await edda.before(() => document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      for (const box of document.querySelectorAll("#row-10 input, #row-11 input")) box.click();
      for (const [selector, text] of [["#f-job", "Typed early"], ["#f-biography", "And *this* too"]]) {
        const field = document.querySelector(selector);
        field?.focus();
        field?.select();
        if (field) document.execCommand("insertText", false, text);
      }
    }));
    await edda.visit("/people");
    await edda.says(".bar .count", "2 chosen");
    await edda.push("Back to draft");
    await edda.says(".notices", "It's a draft again: 2.");
    check(`${name}: an action also applies to rows that were selected before the script was loaded`, true);
    // The page is loaded again with both selected, and other parts of the test require them to be
    // published.
    await edda.visit("/people");
    await edda.says(".bar .count", "2 chosen");
    await edda.push("Publish");
    await edda.says(".notices", "Published: 2.");
    await edda.visit("/people/12/edit");
    await edda.until(() => document.querySelector("#edit").getAttribute("phx-unsaved") === "yes");
    check(`${name}: a confirmation is required for leaving text that was typed before the script was loaded`, true);
    await edda.save();
    const saved = await edda.run(() => document.querySelector("main").innerText);
    check(`${name}: and it's saved`, saved.includes("Typed early") && saved.includes("And this too"), saved);
    await edda.close();
  },

  async "a list that is filtered by a link"(browser, server, name) {
    const edda = await person(browser, server, 2);
    await edda.visit("/publications");
    const [author, id] = await edda.run(() => { const link = document.querySelector("tbody .references a"); return [link.textContent, link.pathname.split("/").pop()]; });
    await edda.choose("#search-authors", author);
    await edda.push("Search");
    await edda.until((id) => new URLSearchParams(location.search).get("authors") === id && document.documentElement.dataset.live === "connected", { given: [id] });
    const lists = await edda.run(() => [...document.querySelectorAll("tbody tr")].map((row) => row.querySelector(".references").innerText));
    check(`${name}: with an author as the filter, only their publications are listed`, lists.length > 0 && lists.every((names) => names.includes(author)) && await edda.run((id) => document.querySelector("#search-authors").value === id, id), `${author}: ${lists.join("; ")}`);
    await edda.close();
  },

  async "links in lists"(browser, server, name) {
    const [edda, eno, vera] = await Promise.all([person(browser, server, 2), person(browser, server, 3), person(browser, server, 1)]);
    const add = async (page, path, link, title, id) => {
      await page.visit(path);
      await page.pick(`#f-${link}-add`, title);
      await page.until((selector) => document.querySelector(selector), { given: [`#f-${link}-${id}`] });
      await page.save();
    };
    await vera.visit("/tags");
    check(`${name}: the publication isn't listed for the tag yet`, !await vera.run(shows, "#row-8", "Requisite variety"));
    await add(edda, "/publications/4/edit", "tags", "robotics", 8);
    await vera.says("#row-8", "Requisite variety in the garden");
    check(`${name}: a new link is displayed in an open list of tags`, true);

    await vera.visit("/talks");
    await add(eno, "/talks/3/edit", "speakers", "Nadia Petrova", 13);
    await pause(200);
    check(`${name}: a speaker isn't displayed as long as their entry is a draft`, !await vera.run(shows, "#row-3", "Nadia"));
    await eno.visit("/people/13");
    await eno.push("Publish");
    await vera.says("#row-3", "Nadia Petrova");
    check(`${name}: the speaker is displayed in the list once their entry is published`, true);
    await Promise.all([edda.close(), eno.close(), vera.close()]);
  },

  async "more choices than are listed"(browser, server, name) {
    const many = (start) => `SELECT 3, 'published', '${start} ' || (one.id * 100 + other.id), one.changed_at FROM person one CROSS JOIN person other WHERE one.id <= 3 AND other.id <= 20`;
    server.sql(`INSERT INTO person (owner_id, state, name, changed_at) ${many("Reader")}`);
    server.sql(`INSERT INTO event (owner_id, state, title, changed_at, starts_on) ${many("Seminar").replace(" FROM", ", '2027-03-01' FROM")}`);
    const [edda, eno, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 3), person(browser, server, 4)]);
    await edda.visit("/publications/4/edit");
    const last = await edda.run(() => [...document.querySelector("#f-authors-add").options].at(-1).label);
    check(`${name}: the number of choices is limited`, last === "Only the first 50 are listed.", last);
    const plain = (page) => page.run(() => [...document.querySelectorAll("#f-authors combo-box :is([type=search], button)")].map((one) => one.checkVisibility()).join());
    check(`${name}: the search field and the buttons for browsers without scripts aren't displayed`, await plain(edda) === "false,false,false", await plain(edda));
    const names = (page) => page.run(() => [...document.querySelectorAll("#f-authors li > span")].map((one) => one.textContent).slice(-2).join());
    for (const one of ["Reader 320", "Reader 215"]) {
      // Enter is pressed before the server has responded to the search.
      await edda.pick("#f-authors-add", one.toLowerCase());
      await edda.says("#f-authors ol", one);
    }
    check(`${name}: rows are added that are only found by a search`, await names(edda) === "Reader 320,Reader 215", await names(edda));
    await edda.save();
    check(`${name}: and saved`, (await edda.run(() => document.querySelector("main").innerText)).includes("Reader 320\nReader 215"));

    await eno.visit("/talks/3/edit");
    const event = () => eno.run(() => {
      const select = document.querySelector("#f-event_id");
      return [select.closest("combo-box").querySelector("[role=combobox]").value, select.selectedOptions[0].label, select.options.length].join();
    });
    await eno.pick("#f-event_id", "seminar 320");
    // An empty option, the chosen one, the first 50, and the text about the others
    const wanted = "Seminar 320,Seminar 320,53";
    await eno.until(() => {
      const { options, selectedOptions } = document.querySelector("#f-event_id");
      return options.length === 53 && selectedOptions[0].label === "Seminar 320";
    });
    check(`${name}: a row is chosen that is only found by a search`, await event() === wanted, await event());
    await ada.visit("/talks/3/edit");
    await ada.fill("#f-title", "Renamed by Ada");
    await ada.save();
    await eno.until(() => document.querySelector("#f-title").value === "Renamed by Ada");
    check(`${name}: it's still chosen after an update`, await event() === wanted, await event());
    await eno.save();
    await eno.says("main", "Seminar 320");
    check(`${name}: and also saved`, true);
    if (!isFirefox) {
      await edda.send("Emulation.setScriptExecutionDisabled", { value: true });
      await edda.navigate(`${server.address}/publications/5/edit`);
      await edda.until(() => location.pathname === "/publications/5/edit" && document.readyState === "complete");
      check(`${name}: without scripts, they are`, await plain(edda) === "true,true,true", await plain(edda));
      await edda.send("Emulation.setScriptExecutionDisabled", { value: false });
    }
    for (const table of ["authorship WHERE person_id IN (SELECT id FROM person WHERE name LIKE 'Reader %')", "person WHERE name LIKE 'Reader %'"]) server.sql(`DELETE FROM ${table}`);
    server.sql("UPDATE talk SET event_id = NULL WHERE id = 3");
    server.sql("DELETE FROM event WHERE title LIKE 'Seminar %'");
    await Promise.all([edda.close(), eno.close(), ada.close()]);
  },

  async "the programme"(browser, server, name) {
    const [eno, vera] = await Promise.all([person(browser, server, 3), person(browser, server, 1)]);
    const lines = () => document.querySelector("main").innerText.split("\n").map((line) => line.trim()).filter(Boolean);
    await vera.visit("/events/1/programme");
    check(`${name}: a viewer can't see drafts or buttons in the programme`, await vera.run(() => document.querySelector("main").innerText.includes("no talks yet") && !document.querySelector("main button, main .button")));
    await eno.visit("/events/1");
    await eno.click('main a[href="/events/1/programme"]');
    await eno.until(() => location.pathname === "/events/1/programme" && document.documentElement.dataset.live === "connected");
    const seen = (await eno.run(lines)).join(" | ");
    check(`${name}: the talks in the programme are grouped by day`, seen.includes("Monday, 5 July 2027 | What a thermostat wants Draft") && seen.includes("Tuesday, 6 July 2027 | Conversation theory in practice Draft"), seen);

    await eno.click('main a[href="/talks/new?event_id=1"]');
    await eno.until(() => location.pathname === "/talks/new" && document.documentElement.dataset.live === "connected");
    await eno.fill("#f-title", "First of two");
    await eno.push("Add and start another");
    await eno.says(".notices", "Added.");
    check(`${name}: the form for another talk has the same event, and the focus is in the first field`, await eno.run(() => document.querySelector("#f-event_id").value === "1" && document.querySelector("#f-title").value === "" && document.activeElement.id === "f-title"));

    await eno.visit("/events/1/programme");
    await eno.push("Publish all drafts");
    await eno.says(".notices", "Published.");
    const took = await vera.until(() => document.querySelectorAll(".programme li[id]").length === 3);
    const others = (await vera.run(lines)).join(" | ");
    check(`${name}: all drafts are added to the open programme of the viewer`, others.includes("Without a day | First of two") && !others.includes("Draft"), took);
    check(`${name}: nothing is left to publish`, await eno.run(() => !document.querySelector("main form")));
    await Promise.all([eno.close(), vera.close()]);
  },

  async "rights that change"(browser, server, name) {
    const [eno, ada] = await Promise.all([person(browser, server, 3), person(browser, server, 4)]);
    const draft = await eno.another("/people/14/edit");
    await eno.visit("/people/15/edit");
    await Promise.all([eno.fill("#f-job", "Typed before"), draft.fill("#f-job", "In a draft")]);
    await pause(400);
    const become = async (role) => {
      await ada.visit("/accounts/3/edit");
      await ada.choose("#f-role", role);
      await ada.save();
    };
    await become("Viewer");
    await eno.says("main", "You can't do this any more");
    check(`${name}: when the role changes, Save is removed from an open form, and the text is preserved`, await eno.run(value, "#f-job") === "Typed before");
    await draft.says("h1", "This doesn't exist any more");
    check(`${name}: the form of a draft is removed, and the text that was typed can still be copied`, await draft.run(() => document.querySelectorAll("main form").length === 0 && document.querySelector("#f-job").value === "In a draft"));
    // The buttons of the form are removed, but the event can still be sent by a script.
    const saved = await eno.run(async () => {
      document.querySelector("#edit").requestSubmit();
      await new Promise((done) => setTimeout(done, 500));
      return document.querySelector(".notices").innerText;
    });
    check(`${name}: saving fails after the role has changed`, saved.includes("not by you"), saved);
    await become("Editor");
    await eno.until(() => [...document.querySelectorAll("main .buttons button")].some((one) => one.textContent === "Save"));
    check(`${name}: Save is available again with the old role`, await eno.run(value, "#f-job") === "Typed before");
    // Sign out on another page in the same browser.
    const other = await eno.another("/people");
    await other.click(".who button");
    await eno.says("h1", "Sign in");
    check(`${name}: after signing out on one page, the others are replaced by the sign-in page`, await eno.run(() => location.pathname === "/sign-in" && !document.querySelector("#f-job")));
    await Promise.all([eno.close(), draft.close(), other.close(), ada.close()]);
  },

  async "the editor"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    await edda.visit("/people/6/edit");
    await edda.run(() => {
      window.inside = document.querySelector("#f-biography");
      window.moved = 0;
      new MutationObserver((changes) => changes.forEach(({ addedNodes, removedNodes }) => { for (const node of [...addedNodes, ...removedNodes]) if (node.matches?.("markdown-editor, markdown-editor *") || node.querySelector?.("markdown-editor")) window.moved++; })).observe(document.body, { childList: true, subtree: true });
      inside.focus();
      inside.setSelectionRange(0, 4);
    });
    await edda.run(() => document.querySelector("markdown-editor [role=toolbar] button").click());
    check(`${name}: the text can be changed with the toolbar`, (await edda.run(value, "#f-biography")).startsWith("**Kofi**"));
    await edda.run(() => inside.setSelectionRange(3, 7));
    await ada.visit("/people/6/edit");
    await ada.fill("#f-name", "Kofi B. Asante");
    await ada.save();
    await edda.until(() => document.querySelector("#f-name").value === "Kofi B. Asante");
    const kept = await edda.run(() => ({ same: document.querySelector("#f-biography") === inside, focus: document.activeElement === inside, from: inside.selectionStart, to: inside.selectionEnd, text: inside.value.slice(0, 8), bar: document.querySelectorAll("markdown-editor [role=toolbar] button").length, moved }));
    check(`${name}: the elements, the focus and the selection of the editor are preserved in an update`, JSON.stringify(kept) === JSON.stringify({ same: true, focus: true, from: 3, to: 7, text: "**Kofi**", bar: 5, moved: 0 }), JSON.stringify(kept));
    await ada.visit("/people/6/edit");
    await ada.fill("#f-biography", "Ada's text");
    await ada.save();
    await edda.says(".theirs", "Ada's text");
    check(`${name}: the text is unchanged after a conflict`, (await edda.run(() => inside.value)).startsWith("**Kofi**"));
    await edda.push("Use theirs");
    await edda.until(() => inside.value === "Ada's text");
    check(`${name}: after Use theirs, the other text is in the same editor, which has the focus`, await edda.run(() => document.querySelector("#f-biography") === inside && document.activeElement === inside && moved === 0));
    await edda.push("Preview");
    await edda.says(".preview", "text");
    await edda.fill("#f-biography", "# Hello\n\n<script>window.bad = 1</script><img src=x onerror='window.bad = 2'>\n\n[a](javascript:window.bad=3) *yes*");
    await edda.says(".preview", "yes");
    await edda.until(() => document.querySelector(".preview em")?.textContent === "yes");
    check(`${name}: in the preview, Markdown is rendered without scripts, handlers or javascript: links`, await edda.run(() => window.bad === undefined && !document.querySelector(".preview script, .preview [onerror], .preview a[href^=javascript]")), await edda.run(() => document.querySelector(".preview").innerHTML));
    await Promise.all([edda.close(), ada.close()]);
  },

  async "a portrait"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    const [small, big] = ["small", "big"].map((title) => join(server.folder, `${title}-${name}.png`));
    writeFileSync(small, picture(60, 40, 8));
    writeFileSync(big, Buffer.concat([picture(60, 40, 8), Buffer.alloc(2_000_000)]));
    await edda.visit("/people/6");
    await edda.click('a[href="/people/6/portrait"]');
    await edda.until(() => location.pathname === "/people/6/portrait");
    await edda.until(connected);
    await edda.attach("#f-portrait", big);
    const said = await edda.run(() => document.querySelector("#f-portrait").validationMessage);
    await edda.push("Save");
    await pause(200);
    check(`${name}: a file with too many bytes isn't sent`, said === "The size of this file is 2.1 MB, and the maximum is 2 MB." && server.uploads().length === 0, said);

    await edda.attach("#f-portrait", small);
    await edda.run(() => { window.input = document.querySelector("#f-portrait"); });
    const version = await edda.run(value, "[name='form.version']");
    await ada.visit("/people/6/edit");
    await ada.fill("#f-name", "Renamed meanwhile");
    await ada.save();
    await edda.says("h1", "Portrait of Renamed meanwhile");
    check(`${name}: a file is still selected after somebody else has changed the person`, await edda.run(() => input === document.querySelector("#f-portrait") && input.files[0].name.startsWith("small-")) && await edda.run(value, "[name='form.version']") === String(Number(version) + 1));
    await edda.save();
    await edda.until(() => document.querySelector(".picture")?.naturalWidth === 60);
    check(`${name}: the picture is displayed on the page of the person`, await edda.run(() => document.querySelector(".picture").alt === "Renamed meanwhile"));
    await ada.until(() => document.querySelector(".picture")?.naturalWidth === 60);
    check(`${name}: and on a page that was already open`, true);

    await edda.click('a[href="/people/6/portrait"]');
    await edda.says("main", "Another picture");
    await edda.push("Remove the picture");
    await edda.says(".notices", "Saved.");
    await ada.until(() => !document.querySelector(".picture"));
    check(`${name}: it's removed from the page once somebody has deleted it`, !await edda.run(() => document.querySelector(".picture")));
    check(`${name}: there are no errors in the console for these pages`, edda.problems.length === 0, edda.problems.join("\n"));
    await Promise.all([edda.close(), ada.close()]);
  },

  async "a restart of the server"(browser, server, name) {
    const [edda, ada] = await Promise.all([person(browser, server, 2), person(browser, server, 4)]);
    await edda.visit("/people/7/edit");
    await edda.fill("#f-job", "Not saved yet");
    await edda.fill("#f-biography", "Nor is this");
    await pause(400);
    const back = await server.again(async () => {
      await edda.until(() => document.documentElement.dataset.live === "disconnected");
      await edda.fill("#f-name", "Typed while it was away");
      await edda.says(".alert", "The connection was lost");
    });
    await edda.until(connected, { limit: 20_000 });
    await pause(400);
    const kept = await edda.run(() => ["#f-name", "#f-job", "#f-biography"].map((one) => document.querySelector(one).value));
    check(`${name}: the input in a form is preserved during a restart of the server`, JSON.stringify(kept) === JSON.stringify(["Typed while it was away", "Not saved yet", "Nor is this"]), JSON.stringify(kept));
    await edda.push("Save");
    await edda.says(".notices", "Saved.");
    await edda.says("main", "Nor is this");
    check(`${name}: the form can be saved after the restart`, await edda.run(shows, "h1", "Typed while it was away"), back);

    await edda.visit("/people/8/edit");
    await edda.fill("#f-job", "Mine");
    const biography = await edda.run(value, "#f-biography");
    await ada.visit("/people/8/edit");
    await pause(400);
    await server.again(async () => {
      await edda.until(() => document.documentElement.dataset.live === "disconnected");
    }, async () => {
      // Ada saves before Edda's browser is connected again.
      await ada.until(connected, { limit: 20_000 });
      await ada.fill("#f-job", "Theirs");
      await ada.fill("#f-name", "Their name");
      await ada.fill("#f-biography", "Their text");
      await ada.save();
    });
    await edda.until(connected, { limit: 20_000 });
    await edda.says(".theirs", "Theirs");
    check(`${name}: a change while Edda was disconnected is displayed as a conflict`, await edda.run(value, "#f-job") === "Mine");
    await edda.until(() => document.querySelector("#f-biography").value === "Their text");
    check(`${name}: unchanged fields contain the values that were saved in the meantime`, biography !== "Their text" && await edda.run(value, "#f-name") === "Their name" && await edda.run(() => document.querySelectorAll(".theirs").length === 1));

    await edda.visit("/people");
    const tick = (page, row) => page.run((row) => document.querySelector(`#row-${row} input`).click(), row);
    await tick(edda, 10);
    await tick(edda, 11);
    await edda.says("main", "2 chosen");
    await ada.visit("/people/10/edit");
    await server.again(async () => {
      await edda.until(() => document.documentElement.dataset.live === "disconnected");
    }, async () => {
      await ada.until(connected, { limit: 20_000 });
      await ada.fill("#f-job", "Changed meanwhile");
      await ada.save();
    });
    await edda.until(connected, { limit: 20_000 });
    await edda.says("main", "2 chosen");
    await edda.says("#row-10", "Changed meanwhile");
    const ticked = await edda.run(() => [...document.querySelectorAll("tbody input:checked")].map((one) => one.closest("tr").id).join());
    check(`${name}: rows are still selected after a restart, also one that Ada has changed`, ticked === "row-10,row-11", ticked);
    await edda.push("Back to draft");
    await edda.says(".notices", "It's a draft again: 2.");
    check(`${name}: and an action applies to them`, true);

    await ada.visit("/tags");
    await tick(ada, 1);
    await tick(ada, 2);
    await ada.says("main", "2 chosen");
    await ada.run(() => line.cut());
    await ada.until(() => document.documentElement.dataset.live === "disconnected");
    const other = await ada.another("/tags");
    await tick(other, 2);
    await other.push("Delete");
    await other.says("h1", "Delete");
    await other.push("Delete");
    await other.says(".notices", "Deleted: 1.");
    await other.close();
    await ada.run(() => line.mend());
    await ada.until(() => document.documentElement.dataset.live === "connected" && !document.querySelector("#row-2"));
    await pause(100);
    const left = await ada.run(() => [document.querySelector(".bar .count").textContent, ...[...document.querySelectorAll("tbody input:checked")].map((one) => one.closest("tr").id)].join());
    check(`${name}: a row that was deleted in the meantime isn't counted as selected`, left === "1 chosen,row-1", left);
    await Promise.all([edda.close(), ada.close()]);
  },
};

const browser = await (isFirefox ? firefox : chrome)();
const status = await onBoth(parts, browser).finally(() => browser.close());
process.exit(status);
