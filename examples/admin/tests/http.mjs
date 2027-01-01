// Test the admin without a browser, on SQLite and on PostgreSQL: the permissions for opening and
// changing entries, requests and events that aren't sent by any page, the recipients of messages,
// and the API with its keys.
//
//     maratus postgres run node tests/http.mjs [WORD]...
//
// If there are any words, only the parts with one of them in the name are run.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pause, until } from "./tools/admin.mjs";
import { check, onBoth } from "./tools/parts.mjs";
import { picture } from "./tools/picture.mjs";
import { visitor } from "./tools/visitor.mjs";

const cast = {
  Vera: { id: 1, role: "viewer" },
  Edda: { id: 2, role: "editor" },
  Eno: { id: 3, role: "editor" },
  Ada: { id: 4, role: "admin" },
};
// The resources with an owner and a state: the table, the column of the title, and the other
// required inputs of a form.
const resources = {
  people: { table: "person", title: "name", needs: {} },
  publications: {
    table: "publication",
    title: "title",
    needs: { kind: "book", year: 2024, "authors[]": 2 },
  },
  events: { table: "event", title: "title", needs: { starts_on: "2027-01-02" } },
  talks: { table: "talk", title: "title", needs: {} },
  projects: { table: "project", title: "title", needs: { starts_on: "2027-01-02" } },
};

// The rules of the admin, defined independently, so that errors in the declarations are found.
const owns = (who, row) => who.role === "admin" || (who.role === "editor" && row.owner === who.id);
const sees = (who, row) => row.state === "published" || owns(who, row);
const actions = {
  edit: owns,
  portrait: owns,
  publish: (who, row) => owns(who, row) && row.state === "draft",
  unpublish: (who, row) => owns(who, row) && row.state === "published",
  "hand-over": (who) => who.role === "admin",
  delete: (who, row) => owns(who, row) && row.state === "draft",
};

/** The rows of a resource, as they are in the database. */
const rowsOf = (server, resource) =>
  server
    .sql(
      `SELECT id, owner_id, state, ${resources[resource].title}, version FROM ${resources[resource].table} ORDER BY id`,
    )
    .map(([id, owner, state, title, version]) => ({
      id: Number(id),
      owner: Number(owner),
      state,
      title,
      version: Number(version),
    }));

/** Everything that could have been changed by a request. */
const everything = (server) =>
  JSON.stringify(
    ["account", "tag", "person", "publication", "event", "talk"]
      .map((table) => server.sql(`SELECT * FROM ${table} ORDER BY id`))
      .concat(
        ["authorship", "speaker", "publication_tag", "talk_tag"].map((table) =>
          server.sql(`SELECT * FROM ${table} ORDER BY 1, 2`),
        ),
      ),
  );

const idsIn = (html) => [...html.matchAll(/<tr id="row-(\d+)">/g)].map(([, id]) => Number(id));
const optionsOf = (html, id) =>
  [
    ...(
      new RegExp(`<select[^>]* id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(html)?.[1] ?? ""
    ).matchAll(/<option value="(\d+)"/g),
  ].map(([, value]) => Number(value));
/** The value of a hidden field in a form. */
const hidden = (html, name) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)[1];
const sorted = (ids) => [...ids].sort((a, b) => a - b).join();
const everyone = async (server) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(cast).map(async ([name, { id }]) => [name, await visitor(server, id)]),
    ),
  );

/** The cookies of somebody who has just signed in. They're required for changing an account. */
const recently = async (server, account) => {
  const nobody = await visitor(server);
  const { headers } = await nobody.request("POST", "/sign-in", { form: { account } });
  return headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");
};
/** Create a key on the account page. */
const newKey = async (server, account, called) => {
  const me = await visitor(server),
    cookie = await recently(server, account);
  const { text } = await me.request("POST", "/account/keys", {
    form: { name: called },
    headers: { cookie },
  });
  return /value="(maratus_[0-9a-f]{64})"/.exec(text)[1];
};
/** Send a request to the API, as a program without cookies. */
const program = async (server, key, method, path, body) => {
  const answer = await fetch(server.address + path, {
    method,
    headers: {
      ...(key && { authorization: `Bearer ${key}` }),
      ...(body && { "content-type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  const text = await answer.text();
  return { status: answer.status, headers: answer.headers, body: text && JSON.parse(text) };
};

const parts = {
  async "signing in"(server, name) {
    const nobody = await visitor(server);
    for (const [to, wanted] of [
      ["/people?state=draft", "/people?state=draft"],
      ["/\t/evil.example", "/"],
      ["/\n/evil.example", "/"],
      ["/\\evil.example", "/"],
      ["//evil.example", "/"],
      ["https://evil.example/", "/"],
      ["javascript:alert(1)", "/"],
      ["", "/"],
    ]) {
      const { status, to: where } = await nobody.request("POST", "/sign-in", {
        form: { account: 2, to },
      });
      check(
        `${name}: after signing in for ${JSON.stringify(to)}, the address is ${wanted}`,
        status === 303 && where === wanted,
        `${status} ${where}`,
      );
    }
    const split = await nobody.request("POST", "/sign-in", {
      form: { account: 2, to: "/a\r\nX-Injected: yes" },
    });
    check(
      `${name}: headers can't be added with an address`,
      split.status === 303 && !split.headers.has("x-injected") && split.to === "/",
      `${split.status} ${split.to}`,
    );
    const cookie = (
      await nobody.request("POST", "/sign-in", { form: { account: 2 } })
    ).headers.getSetCookie()[0];
    check(
      `${name}: the cookie isn't available to scripts, or sent with a form of another site`,
      /^session=[0-9a-f]{64}; /.test(cookie) &&
        ["Path=/", "HttpOnly", "SameSite=Lax"].every((part) => cookie.split("; ").includes(part)),
      cookie,
    );
    for (const account of ["99", "0", "-1", "abc", ""]) {
      const { status, headers } = await nobody.request("POST", "/sign-in", { form: { account } });
      check(
        `${name}: there's no account ${JSON.stringify(account)}`,
        status === 404 && !headers.has("set-cookie"),
        status,
      );
    }
    const token = cookie.split(";")[0];
    check(
      `${name}: only the digest of the token is stored in the database`,
      server.sql("SELECT digest FROM account_token").every(([digest]) => digest !== token.split("=")[1]),
    );
  },

  async nobody(server, name) {
    const nobody = await visitor(server),
      before = everything(server),
      wrong = [];
    for (const path of [
      "/",
      "/people",
      "/people?q=a",
      "/people/2",
      "/people/2/edit",
      "/people/new",
      "/events/1/programme",
      "/accounts",
      "/tags/1/delete",
      "/nothing",
    ]) {
      const got = await nobody.request("GET", path);
      if (
        got.status !== 303 ||
        got.to !== (path === "/" ? "/sign-in" : `/sign-in?to=${encodeURIComponent(path)}`)
      )
        wrong.push(`GET ${path}: ${got.status} ${got.to}`);
      const posted = await nobody.request("POST", path, {
        form: { "form.version": 1, name: "Nobody's", "form.do": "save" },
      });
      if (posted.status !== 303 || posted.to !== "/sign-in")
        wrong.push(`POST ${path}: ${posted.status} ${posted.to}`);
    }
    const forged = await nobody.request("GET", "/people", {
      headers: { cookie: "session=" + "0".repeat(64) },
    });
    if (forged.status !== 303) wrong.push(`a made-up session: ${forged.status}`);
    check(
      `${name}: without an account, every address is redirected to the sign-in page`,
      wrong.length === 0,
      wrong.join("\n"),
    );
    check(`${name}: without an account, nothing can be changed`, everything(server) === before);
  },

  async rights(server, name) {
    const people = await everyone(server),
      before = everything(server),
      wrong = [];
    let asked = 0;
    await Promise.all(
      Object.entries(cast).map(async ([person, who]) => {
        const expect = async (status, method, path, form) => {
          asked++;
          const got = await people[person].request(method, path, { form });
          if (got.status !== status)
            wrong.push(`${person}: ${method} ${path}: ${got.status}, not ${status}`);
        };
        const values = {
          "form.version": 1,
          "form.do": "save",
          name: "Changed",
          title: "Changed",
          role: "admin",
          active: "yes",
          owner_id: who.id,
          state: "published",
          kind: "book",
          year: 2020,
        };
        for (const resource of Object.keys(resources)) {
          await expect(who.role === "viewer" ? 403 : 200, "GET", `/${resource}/new`);
          if (who.role === "viewer") await expect(403, "POST", `/${resource}/new`, values);
          for (const row of rowsOf(server, resource)) {
            await expect(sees(who, row) ? 200 : 404, "GET", `/${resource}/${row.id}`);
            for (const [action, may] of Object.entries(actions)) {
              const isThere = sees(who, row) && (action !== "portrait" || resource === "people");
              const status = !isThere ? 404 : may(who, row) ? 200 : 403;
              await expect(status, "GET", `/${resource}/${row.id}/${action}`);
              if (status !== 200)
                await expect(status, "POST", `/${resource}/${row.id}/${action}`, values);
            }
          }
          await expect(404, "GET", `/${resource}/9999`);
          await expect(404, "POST", `/${resource}/9999/edit`, values);
        }
        for (const event of rowsOf(server, "events"))
          await expect(sees(who, event) ? 200 : 404, "GET", `/events/${event.id}/programme`);
        await expect(who.role === "viewer" ? 403 : 200, "GET", "/tags/new");
        for (const action of ["edit", "delete"]) {
          await expect(who.role === "admin" ? 200 : 403, "GET", `/tags/1/${action}`);
          if (who.role !== "admin") await expect(403, "POST", `/tags/1/${action}`, values);
        }
        await expect(who.role === "admin" ? 200 : 403, "GET", "/accounts/new");
        if (who.role !== "admin") await expect(403, "POST", "/accounts/new", values);
        for (const { id, role } of Object.values(cast)) {
          const visible = who.role === "admin" || (who.role === "editor" && role !== "viewer");
          const status = !visible ? 404 : who.role === "admin" && id !== who.id ? 200 : 403;
          await expect(visible ? 200 : 404, "GET", `/accounts/${id}`);
          await expect(status, "GET", `/accounts/${id}/edit`);
          if (status !== 200) await expect(status, "POST", `/accounts/${id}/edit`, values);
        }
      }),
    );
    check(
      `${name}: ${asked} requests for rows and actions have the status that results from the rules`,
      wrong.length === 0,
      wrong.slice(0, 20).join("\n"),
    );
    check(`${name}: nothing is changed by those that aren't allowed`, everything(server) === before);
  },

  async "lists, counts and choices"(server, name) {
    const people = await everyone(server),
      wrong = [];
    for (const [person, who] of Object.entries(cast)) {
      const get = async (path) => (await people[person].request("GET", path)).text;
      for (const resource of Object.keys(resources)) {
        const all = rowsOf(server, resource),
          seen = all.filter((row) => sees(who, row)),
          found = [];
        for (let page = 1; page <= 4; page++)
          found.push(...idsIn(await get(`/${resource}?page=${page}`)));
        if (sorted(found) !== sorted(seen.map((row) => row.id)))
          wrong.push(`${person} /${resource}: ${sorted(found)}`);
        const drafts = seen.filter((row) => row.state === "draft"),
          narrowed = await get(`/${resource}?state=draft`);
        if (sorted(idsIn(narrowed)) !== sorted(drafts.map((row) => row.id)))
          wrong.push(`${person} /${resource}?state=draft: ${sorted(idsIn(narrowed))}`);
        const counts = [...narrowed.matchAll(/<span class="count">(\d+)<\/span>/g)].map(
          ([, count]) => Number(count),
        );
        if (
          counts.length &&
          counts.join() !== [seen.length, drafts.length, seen.length - drafts.length].join()
        )
          wrong.push(`${person} /${resource}: counts ${counts}`);
        if (!counts.length && drafts.length) wrong.push(`${person} /${resource}: no counts`);
        for (const row of all.filter((row) => !sees(who, row))) {
          const searched = await get(`/${resource}?q=${encodeURIComponent(row.title)}`);
          if (idsIn(searched).includes(row.id))
            wrong.push(`${person} /${resource}: a search finds the hidden row ${row.title}`);
        }
      }
      // The links by which a list can be filtered: the link table, its columns, and the resource of
      // the other rows.
      const links = [
        ["publications", "authors", "authorship", "publication_id", "person_id", "people"],
        ["publications", "tags", "publication_tag", "publication_id", "tag_id", "tags"],
        ["talks", "speakers", "speaker", "talk_id", "person_id", "people"],
        ["talks", "tags", "talk_tag", "talk_id", "tag_id", "tags"],
        ["projects", "members", "member", "project_id", "person_id", "people"],
      ];
      for (const [resource, link, between, mine, theirs, other] of links) {
        const both = server
            .sql(`SELECT ${mine}, ${theirs} FROM ${between}`)
            .map((pair) => pair.map(Number)),
          known =
            other === "tags"
              ? server.sql("SELECT id FROM tag").map(([id]) => Number(id))
              : rowsOf(server, other)
                  .filter((row) => sees(who, row))
                  .map((row) => row.id),
          open = rowsOf(server, resource)
            .filter((row) => sees(who, row))
            .map((row) => row.id);
        let page;
        for (const id of new Set(both.map(([, id]) => id))) {
          page = await get(`/${resource}?${link}=${id}`);
          const wanted = known.includes(id)
            ? both.filter(([row, one]) => one === id && open.includes(row)).map(([row]) => row)
            : [];
          if (sorted(idsIn(page)) !== sorted(wanted))
            wrong.push(`${person} /${resource}?${link}=${id}: ${sorted(idsIn(page))}`);
        }
        page = await get(`/${resource}`);
        if (sorted(optionsOf(page, `search-${link}`)) !== sorted(known))
          wrong.push(
            `${person} /${resource}: ${link} to choose: ${sorted(optionsOf(page, `search-${link}`))}`,
          );
      }
      if (who.role === "viewer") continue;
      const form = await get("/talks/new"),
        paper = await get("/publications/new");
      const visible = (resource) =>
        sorted(
          rowsOf(server, resource)
            .filter((row) => sees(who, row))
            .map((row) => row.id),
        );
      if (sorted(optionsOf(form, "f-event_id")) !== visible("events"))
        wrong.push(`${person}: events to choose: ${sorted(optionsOf(form, "f-event_id"))}`);
      if (sorted(optionsOf(form, "f-speakers-add")) !== visible("people"))
        wrong.push(`${person}: speakers to choose: ${sorted(optionsOf(form, "f-speakers-add"))}`);
      if (sorted(optionsOf(paper, "f-authors-add")) !== visible("people"))
        wrong.push(`${person}: authors to choose: ${sorted(optionsOf(paper, "f-authors-add"))}`);
    }
    check(
      `${name}: lists, counts, searches and choices only contain visible entries`,
      wrong.length === 0,
      wrong.join("\n"),
    );
  },

  async "a row from new to deleted"(server, name) {
    const people = await everyone(server);
    for (const [resource, { table, title, needs }] of Object.entries(resources)) {
      const wrong = [],
        expect = (what, passed, got) => passed || wrong.push(`${what}: ${got}`),
        count = () => Number(server.sql(`SELECT count(*) FROM ${table}`)[0][0]),
        before = count();
      const get = (person, path) => people[person].request("GET", path);
      const post = (path, form) =>
        people.Edda.request("POST", path, { form: { "form.do": "save", ...form } });

      const empty = await post(`/${resource}/new`, { "form.version": 0 });
      expect(
        "an empty form",
        empty.status === 422 && empty.text.includes('aria-invalid="true"') && count() === before,
        empty.status,
      );
      const added = await post(`/${resource}/new`, {
        "form.version": 0,
        [title]: "Fresh & new",
        ...needs,
      });
      const [row, id] = /^\/\w+\/(\d+)/.exec(added.to) ?? [];
      expect("adding", added.status === 303 && row && count() === before + 1, added.status);
      const version = () => server.sql(`SELECT version FROM ${table} WHERE id = ${id}`)[0][0],
        change = (action, form) => post(`${row}/${action}`, { "form.version": version(), ...form }),
        seenBy = async (person) => {
          const page = await get(person, row),
            list = await get(person, `/${resource}?q=fresh`);
          return page.text.includes("Fresh &amp; new") && idsIn(list.text).includes(Number(id));
        };
      expect("a draft is only for its owner", (await seenBy("Edda")) && !(await seenBy("Eno")));

      const list = await people.Vera.open(`/${resource}?q=fresh`),
        published = await change("publish");
      expect("publishing", published.status === 303 && (await seenBy("Vera")), published.status);
      const old = version(),
        edited = await change("edit", { [title]: "Fresh & changed" }),
        late = await post(`${row}/edit`, { "form.version": old, [title]: "Too late" });
      expect("editing", edited.status === 303, edited.status);
      expect("a late change", late.status === 422, late.status);
      const page = await get("Vera", row);
      expect("the page", page.text.includes("Fresh &amp; changed"), page.status);
      const early = await change("delete");
      expect("deleting what's published", early.status === 403, early.status);
      await change("unpublish");
      expect("back to a draft", !(await seenBy("Vera")));
      const deleted = await change("delete");
      expect(
        "deleting",
        deleted.status === 303 && count() === before && (await get("Edda", row)).status === 404,
        deleted.status,
      );
      const news = () => JSON.stringify(list.news),
        says = "The list has changed since you opened it.";
      await until(() => news().includes(says));
      expect(
        "an open list has a notice after a change",
        news().includes(says) && !news().includes("Fresh"),
        news(),
      );
      list.close();
      check(
        `${name}: ${resource}: add, publish, edit, change back to a draft and delete`,
        wrong.length === 0,
        wrong.join("\n"),
      );
    }
  },

  async "a time without scripts"(server, name) {
    const { Edda } = await everyone(server);
    const post = (path, form) => Edda.request("POST", path, { form: { "form.do": "save", ...form } });
    const add = (closes_at) =>
      post("/events/new", { "form.version": 0, title: "A walk", starts_on: "2026-03-08", closes_at });
    const added = await add("2026-03-01T09:30"),
      [row] = /^\/\w+\/\d+/.exec(added.to) ?? [];
    const page = (await Edda.request("GET", row)).text;
    check(
      `${name}: a time is displayed in UTC`,
      page.includes('<time datetime="2026-03-01T09:30:00Z">1 Mar 2026, 09:30 UTC</time>'),
      page.slice(page.indexOf("Registration"), page.indexOf("Registration") + 300),
    );
    const form = (await Edda.request("GET", `${row}/edit`)).text,
      field = /<input type="datetime-local"[^>]*>/.exec(form)?.[0] ?? "";
    check(
      `${name}: it's also in UTC in the form`,
      field.includes('value="2026-03-01T09:30"') && />UTC<\/local-zone>/.test(form),
      field,
    );
    const wrong = await add("tomorrow");
    check(
      `${name}: a time that isn't valid is rejected with a message`,
      wrong.status === 422 && wrong.text.includes("Enter a date and a time such as 2026-03-01T09:30."),
      wrong.status,
    );
    const deleted = await post(`${row}/delete`, { "form.version": hidden(form, "form.version") });
    check(`${name}: the event is deleted`, deleted.status === 303, deleted.status);
  },

  async "forms with additional fields"(server, name) {
    const people = await everyone(server),
      columns = "owner_id, state, version, portrait, id";
    const row = () => server.sql(`SELECT ${columns}, name FROM person WHERE id = 11`)[0].join("|");
    const before = row().split("|"),
      extra = {
        owner_id: 3,
        state: "draft",
        version: 99,
        portrait: "../../secret",
        id: 77,
        changed_at: 0,
        "form.other": "x",
      };
    const saved = await people.Edda.request("POST", "/people/11/edit", {
      form: {
        "form.version": before[2],
        "form.do": "save",
        name: "Changed by its owner",
        ...extra,
      },
    });
    const after = row().split("|");
    check(
      `${name}: only the inputs of the action can be changed with a form`,
      saved.status === 303 &&
        saved.to === "/people/11?did=edit" &&
        after[5] === "Changed by its owner" &&
        after[0] === before[0] &&
        after[1] === before[1] &&
        Number(after[2]) === Number(before[2]) + 1 &&
        after[3] === before[3],
      `${saved.status} ${before} ${after}`,
    );

    const unsaved = async (what, person, path, form, words) => {
      const all = everything(server),
        got = await people[person].request("POST", path, { form });
      check(
        `${name}: ${what}`,
        got.status === 422 && got.text.includes(words) && everything(server) === all,
        `${got.status} ${/<div class="notices"[\s\S]*?<\/div>/.exec(got.text)?.[0]}`,
      );
    };
    await unsaved(
      "a talk can't be at an event that isn't visible to the owner",
      "Eno",
      "/talks/new",
      { "form.do": "save", title: "At a hidden event", event_id: 5 },
      "Choose one from the list.",
    );
    await unsaved(
      "a talk can't have a speaker who isn't visible to the owner",
      "Eno",
      "/talks/new",
      { "form.do": "save", title: "With a hidden speaker", "speakers[]": 1 },
      "Choose from the list.",
    );
    await unsaved(
      "a talk can't have a speaker who doesn't exist",
      "Eno",
      "/talks/new",
      { "form.do": "save", title: "With nobody", "speakers[]": 9999 },
      "Choose from the list.",
    );

    // Edda can't see 13 and 14. Only 13 is an author of her publication, and 9999 doesn't exist.
    server.sql("INSERT INTO authorship (publication_id, person_id, position) VALUES (4, 13, 9)");
    const [[version]] = server.sql("SELECT version FROM publication WHERE id = 4");
    const answers = await Promise.all(
      [13, 14, 9999].map(async (id) => {
        const { status, text } = await people.Edda.request("POST", "/publications/4/edit", {
          form: { "form.do": "save", "form.version": version, "authors[]": id },
        });
        return `${status} ${text.replace(new RegExp(`\\b${id}\\b`, "g"), "ID")}`;
      }),
    );
    server.sql("DELETE FROM authorship WHERE publication_id = 4 AND person_id = 13");
    const [linked, ...others] = answers;
    let at = 0;
    while (at < linked.length && others.every((one) => one[at] === linked[at])) at++;
    check(
      `${name}: the page for a hidden author is the same with and without a link, and for one who doesn't exist`,
      linked.startsWith("422") &&
        linked.includes("Choose from the list.") &&
        new Set(answers).size === 1,
      answers.map((one) => one.slice(Math.max(at - 60, 0), at + 60)).join("\n"),
    );
    await unsaved(
      "a form without the version of the row isn't saved",
      "Edda",
      "/people/11/edit",
      { "form.do": "save", name: "Without a version" },
      "changed",
    );
    await unsaved(
      "an option that doesn't exist",
      "Ada",
      "/publications/new",
      { "form.do": "save", title: "A film", kind: "film", year: 2020 },
      "Choose one of the options.",
    );
    await unsaved(
      "an invalid year",
      "Ada",
      "/publications/new",
      { "form.do": "save", title: "Late", kind: "book", year: "99999999999999999999" },
      "number",
    );
    await unsaved(
      "a year outside the range of the column",
      "Ada",
      "/publications/new",
      { "form.do": "save", title: "Late", kind: "book", year: "3000000000" },
      "",
    );
    await unsaved(
      "an invalid date",
      "Ada",
      "/talks/new",
      { "form.do": "save", title: "Never", given_on: "2026-02-30" },
      "date",
    );
    await unsaved(
      "a character that can't be stored in a database",
      "Edda",
      "/people/11/edit",
      { "form.do": "save", "form.version": after[2], name: "Zero \0 width" },
      "",
    );
  },

  async "events that aren't sent by any page"(server, name) {
    const people = await everyone(server);
    const unchanged = async (what, person, path, tries) => {
      const before = everything(server),
        page = await people[person].open(path),
        wrong = [];
      for (const [event, texts] of tries) {
        const answer = await page.event(event, texts);
        if (!answer.answer)
          wrong.push(`${event} ${JSON.stringify(texts)}: ${JSON.stringify(answer).slice(0, 200)}`);
      }
      if (everything(server) !== before) wrong.push("something changed");
      page.close();
      check(`${name}: ${what}`, wrong.length === 0, wrong.join("\n"));
    };
    const version = (id) => server.sql(`SELECT version FROM person WHERE id = ${id}`)[0][0];
    const bulk = [
      "delete",
      "sure:delete",
      "publish",
      "unpublish",
      "hand-over",
      "edit",
      "new",
      "nothing",
    ];
    await unchanged(
      "a viewer can't change rows with an event of the list",
      "Vera",
      "/people",
      bulk.map((action) => [
        "act",
        [
          ["form.do", action],
          ["rows[]", `2:${version(2)}`],
          ["rows[]", `1:${version(1)}`],
        ],
      ]),
    );
    await unchanged(
      "a viewer can't change a row with an event of its page",
      "Vera",
      "/people/2",
      bulk.map((action) => ["act", { "form.action": action, "form.version": version(2) }]),
    );
    await unchanged(
      "an editor can't change the rows of others with an event of the list",
      "Eno",
      "/people",
      bulk.map((action) => [
        "act",
        [
          ["form.do", action],
          ["rows[]", `2:${version(2)}`],
          ["rows[]", `1:${version(1)}`],
        ],
      ]),
    );
    await unchanged(
      "an editor can't change the row of another person with an event of its page",
      "Eno",
      "/people/2",
      bulk.map((action) => ["act", { "form.action": action, "form.version": version(2) }]),
    );
    const second = `2:${version(2)}`,
      odd = ["2", "2:", ":1", "2:x", "-2:1", "2:1:1", "99999999999999999999:1", ""];
    await unchanged("events with other names and other fields have no effect", "Ada", "/people", [
      ["delete", { "rows[]": second }],
      ["", {}],
      ["act", {}],
      ["act?form.do=sure:delete", { "rows[]": second }],
      ["act", { "form.do": "sure:delete" }],
      ["act", { "form.do[]": "sure:delete", "rows[]": second }],
      ["act", { "form.do": "sure:delete", rows: second, "rows[0]": second, "rows[][]": second }],
      ["act", [["form.do", "unpublish"], ...odd.map((row) => ["rows[]", row])]],
      ["tick", { "form.all": "yes", "rows[]": "x" }],
      ["all", { "rows[]": second }],
      ["act", { "form.do": "unpublish" }],
    ]);
    await unchanged("events with other names and other fields have no effect on a form", "Ada", "/people/2/edit", [
      ["typed", {}],
      [
        "typed",
        [
          ["name", "a"],
          ["name", "b"],
          ["form.was.name", "7"],
          ["_target", "form.version"],
          ["_target", ""],
        ],
      ],
      ["typed", { "form.press": "take:nothing", "form.version": "-1" }],
      ["typed", { "form.version": "99999999999999999999" }],
      ["left", { _target: "nothing" }],
      ["save", {}],
      ["save", { "form.version": "0", name: "" }],
      ["save", { "form.version": "77", name: "From the future" }],
      ["save", { "form.do": "drop:speakers:1" }],
      ["other", { name: "x" }],
    ]);
    // Vera's page is open when she loses the right to see the row.
    const page = await people.Vera.open("/people/10"),
      form = { "form.version": version(10), "form.do": "save" };
    const taken = await people.Edda.request("POST", "/people/10/unpublish", { form });
    const code = await Promise.race([page.gone, pause(5000)]),
      again = await people.Vera.request("GET", "/people/10");
    check(
      `${name}: a row that is hidden now isn't left on an open page`,
      taken.status === 303 && code === 4000 && again.status === 404,
      `${taken.status} ${code} ${again.status} ${JSON.stringify(page.news).slice(0, 300)}`,
    );
    page.close();
    await people.Edda.request("POST", "/people/10/publish", {
      form: { ...form, "form.version": version(10) },
    });
  },

  async "keys for the API"(server, name) {
    const edda = await visitor(server),
      cookie = await recently(server, cast.Edda.id);
    const asked = (method, path, form, more = { cookie }) =>
      edda.request(method, path, { form, headers: more });
    const first = await asked("GET", "/account"),
      unnamed = await asked("POST", "/account/keys", { name: " " }),
      tooLong = await asked("POST", "/account/keys", { name: "x".repeat(101) }),
      made = await asked("POST", "/account/keys", { name: "<i>Library</i>" });
    const key = /value="(maratus_[0-9a-f]{64})"/.exec(made.text)?.[1],
      after = await asked("GET", "/account");
    check(
      `${name}: a key is created on the account page, and displayed once`,
      made.status === 200 &&
        key &&
        !first.text.includes("never used") &&
        after.text.includes("&lt;i&gt;Library&lt;/i&gt;, added") &&
        after.text.includes("never used") &&
        !after.text.includes(key),
      `${made.status} ${key}`,
    );
    check(
      `${name}: a key has a name`,
      unnamed.status === 422 && tooLong.status === 422,
      `${unnamed.status} ${tooLong.status}`,
    );
    check(
      `${name}: only the digest of the key is stored in the database`,
      server.sql("SELECT digest FROM account_key").join() ===
        createHash("sha256").update(key).digest("hex"),
    );
    const session = cookie.split("; ").find((one) => one.startsWith("session="));
    const old = await asked("POST", "/account/keys", { name: "Later" }, { cookie: session });
    check(
      `${name}: a key can only be created after a recent sign-in`,
      old.status === 303 && old.to === "/sign-in?to=%2Faccount",
      `${old.status} ${old.to}`,
    );

    const status = async (headers) =>
      (await fetch(`${server.address}/api/people`, { headers })).status;
    const accepted = async () => (await program(server, key, "GET", "/api/people")).status;
    const got = [
      await accepted(),
      await status({ authorization: `bearer  ${key}` }),
      await status({ authorization: `bearer ${key}` }),
      await status({}),
      await status({ cookie }),
      await status({ authorization: `Bearer ${key.slice(0, -1)}${key.endsWith("0") ? 1 : 0}` }),
      await status({ authorization: key }),
      await status({ authorization: `Basic ${btoa(`edda:${key}`)}` }),
    ];
    check(
      `${name}: the API requires the key, and not a session`,
      got.join() === "200,401,200,401,401,401,401,401",
      got.join(),
    );
    const used = await asked("GET", "/account");
    check(`${name}: the last use is displayed`, used.text.includes("last used"));

    const list = await (await visitor(server, cast.Eno.id)).open("/people?q=program"),
      added = await program(server, key, "POST", "/api/people", { name: "Added by a program" }),
      shown = await program(server, key, "POST", `${added.headers.get("location")}/publish`, {
        version: added.body.version,
      });
    await until(() => list.news.length > 0);
    check(
      `${name}: open pages are updated after a change by a program`,
      added.status === 201 &&
        shown.status === 200 &&
        JSON.stringify(list.news).includes("The list has changed"),
      `${added.status} ${shown.status} ${JSON.stringify(list.news)}`,
    );
    list.close();

    const [[id]] = server.sql("SELECT id FROM account_key");
    const byEno = await asked("POST", `/account/keys/${id}/remove`, {}, { cookie: await recently(server, cast.Eno.id) }),
      stillValid = await accepted();
    server.sql(`UPDATE account SET active = false WHERE id = ${cast.Edda.id} RETURNING id`);
    const inactive = await accepted();
    server.sql(`UPDATE account SET active = true WHERE id = ${cast.Edda.id} RETURNING id`);
    const active = await accepted();
    check(
      `${name}: a key isn't valid while the account is inactive, and can't be removed by others`,
      [byEno.status, stillValid, inactive, active].join() === "404,200,401,200",
      [byEno.status, stillValid, inactive, active].join(),
    );
    const removed = await asked("POST", `/account/keys/${id}/remove`, {}, { cookie: await recently(server, cast.Edda.id) }),
      end = await program(server, key, "GET", "/api/people");
    check(
      `${name}: a removed key can't be used any more`,
      removed.to === "/account?did=no-key" &&
        end.status === 401 &&
        end.headers.get("www-authenticate") === 'Bearer error="invalid_token"' &&
        end.headers.get("content-type") === "application/problem+json",
      `${removed.status} ${removed.to} ${end.status}`,
    );
  },

  async "the API for each person"(server, name) {
    const wrong = [];
    for (const [person, who] of Object.entries(cast)) {
      const key = await newKey(server, who.id, "Test"),
        get = async (path) => (await program(server, key, "GET", path)).body,
        description = await get("/api/openapi.json"),
        rows = {};
      for (const resource of ["people", "publications", "events", "talks", "projects", "tags", "accounts", "history"]) {
        rows[resource] = [];
        for (let next = `/api/${resource}`; next; ) {
          const page = await get(next);
          rows[resource].push(...page.rows);
          next = page.next;
        }
        if (!resources[resource]) continue;
        const seen = rowsOf(server, resource).filter((row) => sees(who, row));
        if (sorted(rows[resource].map(({ id }) => id)) !== sorted(seen.map(({ id }) => id)))
          wrong.push(`${person} /api/${resource}: ${sorted(rows[resource].map(({ id }) => id))}`);
      }
      // `uv` is called for each person, because the description depends on their permissions.
      const { status, stdout, stderr } = spawnSync("uv", ["run", "tests/description.py"], {
        input: JSON.stringify({ description, rows }),
        encoding: "utf8",
      });
      if (status) wrong.push(`${person}: ${stdout || stderr}`);
    }
    check(
      `${name}: the rows in the API are the ones on the pages, and the description is valid`,
      wrong.length === 0,
      wrong.join("\n"),
    );
  },

  async "the recipients of messages"(server, name) {
    const people = await everyone(server),
      secret = `Hidden-${Math.random().toString(36).slice(2)}`;
    const paths = [
      "/people",
      "/people?sort=-changed_at",
      "/publications",
      "/publications/4",
      "/events",
      "/events/1/programme",
      "/talks",
      "/talks/3",
      "/tags",
      "/tags/1",
      "/history",
    ];
    const open = (person) => Promise.all(paths.map((path) => people[person].open(path)));
    const pages = { Vera: await open("Vera"), Eno: await open("Eno"), Ada: await open("Ada") };
    const add = async (path, form) => {
      const { status, to, text } = await people.Edda.request("POST", path, {
        form: { "form.do": "save", ...form },
      });
      if (status !== 303)
        throw new Error(
          `${path}: ${status} ${/<div class="notices"[\s\S]*?<\/div>/.exec(text)?.[0]}`,
        );
      return /^\/\w+\/(\d+)/.exec(to)[1];
    };
    const change = async (path, form = {}) => {
      const [, resource, id] = path.split("/");
      const { status } = await people.Edda.request("POST", path, {
        form: {
          "form.do": "save",
          "form.version": server.sql(
            `SELECT version FROM ${resources[resource].table} WHERE id = ${id}`,
          )[0][0],
          ...form,
        },
      });
      if (status !== 303) throw new Error(`${path}: ${status}`);
    };
    // Edda's drafts, with links to rows that are open on the pages of others.
    const person = await add("/people/new", {
      name: `${secret} person`,
      job: secret,
      email: `${secret}@example.org`,
      biography: secret,
    });
    const publication = await add("/publications/new", {
      title: `${secret} publication`,
      kind: "book",
      year: 2020,
      "authors[]": person,
      "tags[]": 1,
      abstract: secret,
    });
    const event = await add("/events/new", {
      title: `${secret} event`,
      place: secret,
      starts_on: "2027-01-01",
    });
    const talk = await add("/talks/new", {
      title: `${secret} talk`,
      event_id: 1,
      "speakers[]": person,
      "tags[]": 1,
      abstract: secret,
    });
    await change("/publications/4/edit", { "authors[]": person });
    await change(`/people/${person}/edit`, { name: `${secret} again` });
    await change(`/events/${event}/edit`, { place: `${secret} elsewhere` });
    const adas = () => JSON.stringify(pages.Ada.map((page) => page.news));
    await until(() => adas().includes(`${secret} elsewhere`));
    await pause(100);
    for (const path of paths)
      for (const one of ["Vera", "Eno"]) await people[one].request("GET", path);
    for (const [one, path] of [
      ["Vera", `/people/${person}`],
      ["Eno", `/publications/${publication}/edit`],
      ["Eno", `/events/${event}/programme`],
      ["Vera", `/talks/${talk}`],
    ])
      await people[one].request("GET", path);
    const told = (one) => people[one].received.some((text) => text.includes(secret));
    check(
      `${name}: a draft isn't visible to anybody else, in a page, message, header or error`,
      !told("Vera") && !told("Eno"),
      [people.Vera, people.Eno]
        .map((one) => one.received.find((text) => text.includes(secret))?.slice(0, 500))
        .join("\n"),
    );
    check(
      `${name}: it's displayed on the open pages of an admin`,
      adas().includes(secret),
    );
    const news = pages.Vera.concat(pages.Eno).flatMap((page) => page.news);
    check(
      `${name}: a page only receives changes of its content`,
      news.every((one) => Object.keys(one).every((key) => key === "news" || key === "title")),
      JSON.stringify(news.slice(0, 3)),
    );

    await change(`/people/${person}/publish`);
    await until(() => told("Vera") && told("Eno"));
    check(
      `${name}: once it's published, it's displayed on the open pages of everybody`,
      told("Vera") && told("Eno"),
    );
    for (const page of Object.values(pages).flat()) page.close();
  },

  async "the history"(server, name) {
    const people = await everyone(server),
      secret = `Recorded-${Math.random().toString(36).slice(2)}`;
    const added = await people.Edda.request("POST", "/people/new", {
      form: { "form.do": "save", name: secret, job: "First" },
    });
    const person = added.to.split("?")[0],
      id = person.split("/")[2];
    for (const job of ["Second", "Third", "Fourth", "Fifth", "Sixth"])
      await people.Edda.request("POST", `${person}/edit`, {
        form: {
          "form.do": "save",
          "form.version": server.sql(`SELECT version FROM person WHERE id = ${id}`)[0][0],
          name: secret,
          job,
        },
      });
    await people.Edda.request("POST", `${person}/publish`, {
      form: { "form.do": "save", "form.version": 6 },
    });
    const entries = server.sql(
      `SELECT id, action, account_id FROM history WHERE resource = 'people' AND row_id = ${id} ORDER BY id`,
    );
    check(
      `${name}: each action on a page is recorded, with the person`,
      entries.map(([, ...one]) => one.join(" ")).join() === "new 2,edit 2,edit 2,edit 2,edit 2,edit 2,publish 2",
      JSON.stringify(entries),
    );
    const wrong = [],
      entry = `/history/${entries[1][0]}`;
    for (const [one, who] of Object.entries(cast)) {
      const page = await people[one].open(person),
        older = await page.event("older"),
        key = await newKey(server, who.id, "Test"),
        seen = [
          page.html.includes("<h2>History</h2>") && page.html.includes("from First to Second") === false,
          JSON.stringify(older).includes("from First to Second"),
          (await people[one].request("GET", "/history")).text.includes(secret),
          (await people[one].request("GET", entry)).status === 200,
          (await program(server, key, "GET", `/api${entry}`)).status === 200,
          JSON.stringify((await program(server, key, "GET", "/api/history")).body).includes(secret),
        ];
      page.close();
      if (!seen.every((it) => it === (who.role === "admin"))) wrong.push(`${one}: ${seen}`);
    }
    check(`${name}: only admins can see the entries, also in the API`, wrong.length === 0, wrong.join("\n"));
    const before = JSON.stringify(server.sql("SELECT * FROM history ORDER BY id")),
      tries = [];
    for (const path of ["/history/new", `${entry}/edit`, `${entry}/delete`]) {
      const { status } = await people.Ada.request("POST", path, {
        form: { "form.do": "save", "form.version": 1, title: "Another", action: "delete" },
      });
      if (status < 400) tries.push(`${path}: ${status}`);
    }
    check(
      `${name}: nobody can change them`,
      tries.length === 0 && JSON.stringify(server.sql("SELECT * FROM history ORDER BY id")) === before,
      tries.join("\n"),
    );
  },

  async "stale and repeated writes"(server, name) {
    const people = await everyone(server),
      version = () => Number(server.sql("SELECT version FROM person WHERE id = 9")[0][0]);
    const seen = version(),
      page = (await people.Edda.request("GET", "/people/9/edit")).text,
      save = (job) =>
        people.Edda.request("POST", "/people/9/edit", {
          form: {
            "form.version": seen,
            "form.was.job": hidden(page, "form.was.job"),
            "form.do": "save",
            job,
          },
        });
    const first = await save("First"),
      second = await save("Second");
    check(
      `${name}: the second change to one version is a conflict, with both texts`,
      first.status === 303 &&
        second.status === 422 &&
        second.text.includes("First") &&
        second.text.includes('value="Second"') &&
        version() === seen + 1,
      `${first.status} ${second.status}`,
    );

    // The same version is saved in six requests at the same time. Only one of these changes
    // succeeds.
    const now = version(),
      all = await Promise.all(
        Array.from({ length: 6 }, (_, at) =>
          people.Edda.request("POST", "/people/9/edit", {
            form: { "form.version": now, "form.do": "save", name: "Same", job: `At once ${at}` },
          }),
        ),
      );
    check(
      `${name}: of several changes at once, one is saved`,
      all.filter(({ status }) => status === 303).length === 1 && version() === now + 1,
      all.map(({ status }) => status).join(),
    );

    const count = () => Number(server.sql("SELECT count(*) FROM tag")[0][0]),
      before = count(),
      form = await people.Ada.open("/tags/new");
    const value = {
      "form.version": "0",
      "form.do": "save",
      name: `Twice on ${name}`,
    };
    const answers = await Promise.all([
      form.event("save", value),
      form.event("save", value),
      form.event("save", value),
    ]);
    check(
      `${name}: only one row is added if an event arrives three times`,
      count() === before + 1 &&
        answers.every(({ answer }) => answer) &&
        answers.filter(({ go }) => go).length === 1,
      `${count() - before} ${JSON.stringify(answers)}`,
    );
    form.close();

    // After "Add and start another", the version shows for which new row a form is. After a new
    // connection, it's sent with the form, because counting on the server has started again at 0.
    const found = [];
    for (const version of ["0", "-1"]) {
      const next = await people.Ada.open("/tags/new"),
        another = { "form.version": version, "form.do": "another", name: `Row ${version} on ${name}`, _target: "name" };
      const [first, ...more] = await Promise.all([1, 2, 3].map(() => next.event("save", another)));
      found.push([count() - before, JSON.stringify(first).includes("Added."), JSON.stringify(more)].join());
      next.close();
    }
    check(
      `${name}: the same applies to "Add and start another", also after a new connection`,
      found.join(" ") === '2,true,[{"answer":[]},{"answer":[]}] 3,true,[{"answer":[]},{"answer":[]}]',
      found.join(" "),
    );

    // An action that fails in its transaction, after the UPDATE.
    const [[lonely]] = server.sql(
      "INSERT INTO publication (owner_id, title, kind, year, changed_at) SELECT owner_id, 'Without an author', kind, year, changed_at FROM publication WHERE id = 1 RETURNING id",
    );
    const list = await people.Vera.open("/publications"),
      own = await people.Ada.open(`/publications/${lonely}`),
      quiet = [list.news.length, own.news.length];
    const failed = await people.Ada.request("POST", "/publications", {
      form: [
        ["form.do", "publish"],
        ["rows[]", `1:${server.sql("SELECT version FROM publication WHERE id = 1")[0][0]}`],
        ["rows[]", `${lonely}:1`],
      ],
    });
    await pause(100);
    const states = server.sql(`SELECT state FROM publication WHERE id IN (1, ${lonely})`).flat();
    check(
      `${name}: if one of two rows can't be published, neither is, and there's no message for any page`,
      failed.status === 200 &&
        failed.text.includes("Without an author") &&
        states.join() === "draft,draft" &&
        list.news.length === quiet[0] &&
        own.news.length === quiet[1],
      `${failed.status} ${states} ${JSON.stringify(own.news)}`,
    );
    list.close();
    own.close();

    const [[deleted]] = server.sql(
      "INSERT INTO publication (owner_id, title, kind, year, changed_at) SELECT owner_id, 'Without an author either', kind, year, changed_at FROM publication WHERE id = 1 RETURNING id",
    );
    server.sql(`DELETE FROM publication WHERE id = ${deleted} RETURNING id`);
    const question = await people.Ada.request("POST", "/publications?q=without+an+author", {
      form: [
        ["form.do", "delete"],
        ["rows[]", `${lonely}:1`],
        ["rows[]", `${deleted}:1`],
      ],
    });
    const heading = question.text.match(/<h1>.*?<\/h1>/s)?.[0];
    check(
      `${name}: before rows are deleted, only those that still exist are counted`,
      heading?.includes("1 chosen") && question.text.split(">Without an author").length === 2,
      `${question.status} ${heading}`,
    );
  },

  async "sessions that end"(server, name) {
    const [eno, ada] = [await visitor(server, 3), await visitor(server, 4)];
    const digests = () =>
      server.sql("SELECT digest FROM account_token WHERE account_id = 3").length;
    const page = await eno.open("/people/13/edit"),
      before = everything(server);
    server.sql(
      name === "SQLite"
        ? "UPDATE account_token SET ends_at = 1 WHERE account_id = 3 RETURNING digest"
        : "UPDATE account_token SET ends_at = to_timestamp(1) WHERE account_id = 3 RETURNING digest",
    );
    const late = await page.event("save", {
      "form.version": "1",
      "form.do": "save",
      name: "After it ended",
    });
    check(
      `${name}: nothing can be saved on an open page after the session has expired`,
      everything(server) === before && late.go === "/sign-in?to=%2Fpeople%2F13%2Fedit",
      JSON.stringify(late).slice(0, 300),
    );
    const refused = await eno.request("GET", "/people");
    check(
      `${name}: no other page can be opened`,
      refused.status === 303 && refused.to.startsWith("/sign-in"),
      refused.status,
    );
    page.close();

    const again = await visitor(server, 3),
      open = await again.open("/people/13");
    const form = {
      "form.version": server.sql("SELECT version FROM account WHERE id = 3")[0][0],
      "form.do": "save",
      name: "Eno Editor",
      email: "eno@example.org",
      role: "editor",
    };
    const off = await ada.request("POST", "/accounts/3/edit", {
      form: { ...form, "active[]": "" },
    });
    const code = await Promise.race([open.gone, pause(5000)]);
    check(
      `${name}: the open pages of an account are closed when it's deactivated`,
      off.status === 303 &&
        code === 4000 &&
        (await again.request("GET", "/people")).status === 303,
      `${off.status} ${code} ${JSON.stringify(open.news).slice(0, 300)}`,
    );
    const back = await ada.request("POST", "/accounts/3/edit", {
      form: { ...form, "form.version": Number(form["form.version"]) + 1, active: "yes" },
    });
    check(
      `${name}: signing in is possible again once it's active`,
      back.status === 303 && (await visitor(server, 3)).cookie !== "" && digests() > 0,
      back.status,
    );
    open.close();
  },

  async portraits(server, name) {
    const people = await everyone(server),
      colour = name.length;
    const stored = (id) => server.sql(`SELECT portrait, version FROM person WHERE id = ${id}`)[0];
    const send = (person, id, file, { version = stored(id)[1], fields = {} } = {}) => {
      const form = new FormData();
      if (version !== null) form.set("form.version", version);
      for (const [field, text] of Object.entries(fields)) form.set(field, text);
      if (file) form.set("portrait", file, file.name);
      return people[person].request("POST", `/people/${id}/portrait`, { body: form });
    };
    const png = (width, height = 40) =>
      new File([picture(width, height, colour)], "Zoë “at home”.png", { type: "image/png" });

    const first = png(60),
      saved = await send("Edda", 11, first),
      [file] = stored(11),
      address = `/people/11/portrait/${file}`;
    check(
      `${name}: an owner uploads a portrait`,
      saved.status === 303 &&
        saved.to === "/people/11?did=portrait" &&
        /^[0-9a-f]{64}\.png$/.test(file),
      `${saved.status} ${saved.to} ${file}`,
    );
    const page = await people.Vera.request("GET", "/people/11"),
      sent = await people.Vera.bytes(address);
    check(
      `${name}: it's visible to everybody who can see the person`,
      page.text.includes(`<img class="picture" src="${address}"`) &&
        sent.status === 200 &&
        sent.bytes.equals(Buffer.from(await first.arrayBuffer())),
      sent.status,
    );
    check(
      `${name}: as a picture, with restrictive headers`,
      sent.headers.get("content-type") === "image/png" &&
        sent.headers.get("x-content-type-options") === "nosniff" &&
        sent.headers.get("content-security-policy") === "default-src 'none'; sandbox" &&
        sent.headers.get("cache-control") === "private, no-cache",
      JSON.stringify([...sent.headers]),
    );
    const again = await people.Vera.bytes(address, { "if-none-match": sent.headers.get("etag") });
    check(
      `${name}: it isn't sent again if it's in the cache of the browser`,
      again.status === 304 && again.bytes.length === 0,
      again.status,
    );

    // Person 1 is one of Edda's drafts, with the same picture.
    const draft = await send("Edda", 1, first);
    const hidden = await Promise.all([
      people.Vera.bytes(address.replace("/11/", "/1/")),
      people.Eno.bytes(address.replace("/11/", "/1/")),
      people.Edda.bytes(address.replace("/11/", "/1/")),
    ]);
    check(
      `${name}: the portrait of a draft is only visible to the owner, even if the file is the same`,
      draft.status === 303 &&
        stored(1)[0] === file &&
        hidden.map(({ status }) => status).join() === "404,404,200",
      hidden.map(({ status }) => status).join(),
    );
    const nobody = await visitor(server),
      away = await nobody.request("GET", address);
    check(`${name}: it isn't available without an account`, away.status === 303, away.status);
    const others = await Promise.all(
      [
        "/people/11/portrait/" + "0".repeat(64) + ".png",
        "/people/12/portrait/" + file,
        "/people/11/portrait/..%2F..%2Fsecret",
        "/people/11/name/" + file,
        "/people/11/portrait/" + file + "/more",
        "/publications/4/portrait/" + file,
      ].map((path) => people.Ada.bytes(path)),
    );
    check(
      `${name}: other file names aren't found`,
      others.every(({ status }) => status === 404),
      others.map(({ status }) => status).join(),
    );

    const rights = [
      await people.Vera.request("GET", "/people/11/portrait"),
      await send("Vera", 11, png(61)),
      await people.Eno.request("GET", "/people/11/portrait"),
      await send("Eno", 11, png(61)),
      await send("Eno", 1, png(61)),
      await send("Edda", 9999, png(61), { version: 1 }),
    ];
    check(
      `${name}: nobody else can change it`,
      rights.map(({ status }) => status).join() === "403,403,403,403,404,404" &&
        stored(11)[0] === file,
      rights.map(({ status }) => status).join(),
    );

    const kept = server.uploads(),
      before = everything(server),
      wrong = [];
    const refused = async (what, words, answer) => {
      const { status, text } = await answer,
        said = text.replaceAll("&#39;", "'");
      if (status !== 422 || !said.includes(words))
        wrong.push(
          `${what}: ${status} ${/<div class="notices"[\s\S]*?<\/div>/.exec(text)?.[0] ?? text.slice(0, 200)}`,
        );
    };
    const named = (content, title = "a.png") => new File([content], title, { type: "image/png" });
    await refused("no file", "Choose a file first.", send("Edda", 11, null));
    await refused("an empty file", "Use a PNG or a JPEG.", send("Edda", 11, named("")));
    await refused(
      "a page with the name of a picture",
      "Use a PNG or a JPEG.",
      send("Edda", 11, named("<html><script>alert(1)</script>")),
    );
    await refused(
      "a drawing",
      "Use a PNG or a JPEG.",
      send("Edda", 11, named("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>")),
    );
    await refused(
      "a file that only starts like a picture",
      "Use a PNG or a JPEG.",
      send("Edda", 11, named(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))),
    );
    await refused(
      "a picture that's too wide",
      "The size of this picture is 4001 by 40 pixels",
      send("Edda", 11, png(4001)),
    );
    await refused(
      "one with too many bytes",
      "The size of this file is 2.1 MB, and the maximum is 2 MB.",
      send("Edda", 11, named(Buffer.concat([picture(60, 40, colour), Buffer.alloc(2_000_000)]))),
    );
    await refused(
      "a text in place of the file",
      "Choose a file first.",
      send("Edda", 11, null, { fields: { portrait: file } }),
    );
    await refused(
      "an old version",
      "has changed since you last saw it",
      send("Edda", 11, png(61), { version: 1 }),
    );
    await refused(
      "no version",
      "has changed since you last saw it",
      send("Edda", 11, png(61), { version: null }),
    );
    await refused(
      "a form of another kind",
      "This isn't a form with files.",
      people.Edda.request("POST", "/people/11/portrait", {
        form: { portrait: file, "form.version": stored(11)[1] },
      }),
    );
    await refused(
      "an incomplete form",
      "This form wasn't received completely.",
      people.Edda.request("POST", "/people/11/portrait", {
        body: "--x\r\nContent-Disposition: form-data; name=portrait; filename=a.png\r\n\r\n",
        headers: { "content-type": "multipart/form-data; boundary=x" },
      }),
    );
    check(
      `${name}: nothing is changed with an invalid portrait, and the reason is displayed`,
      wrong.length === 0 && everything(server) === before,
      wrong.join("\n"),
    );
    // The two with an old version are valid pictures, which could have been stored.
    check(
      `${name}: only pictures are stored`,
      server.uploads().length === kept.length + 1 &&
        server.uploads().every((title) => /^[0-9a-f]{64}\.png$/.test(title)),
      server.uploads().join(),
    );

    const removed = await send("Edda", 11, null, { fields: { "form.do": "remove" } });
    const gone = await people.Vera.bytes(address);
    check(
      `${name}: an owner removes it`,
      removed.status === 303 &&
        stored(11)[0] === "" &&
        gone.status === 404 &&
        server.uploads().includes(file),
      `${removed.status} ${stored(11)} ${gone.status}`,
    );
  },

  async "odd addresses"(server, name) {
    const ada = await visitor(server, 4),
      wrong = [];
    const expect = async (path, ...statuses) => {
      const { status, text } = await ada.request("GET", path);
      if (!statuses.includes(status))
        wrong.push(`${path.slice(0, 100)}: ${status} ${text.slice(0, 100)}`);
    };
    for (const path of [
      "/people/0",
      "/people/-1",
      "/people/1e3",
      "/people/2.0",
      "/people/99999999999999999999",
      "/people/9223372036854775807",
      "/people/x/edit",
      "/people/2/nothing",
      "/people/2/edit/more",
      "/people/2/",
      "/nothing",
      "/people/new/edit",
      "/events/x/programme",
    ])
      await expect(path, 404);
    await expect("/people/%00", 400);
    for (const query of [
      "page=99999999999999999999",
      "page=9223372036854775807",
      "page=400000000000000000",
      "page=-1",
      "page=x",
      "sort=nothing",
      "sort=-",
      "sort=name;DROP TABLE person",
      "state=nothing",
      "owner_id=x",
      "owner_id=99999999999999999999",
      "q=%00",
      "q=%ff%fe",
      "q=%",
      "q=" + "a+".repeat(1000),
      "q=" + "a".repeat(9000),
      "q='%22;--",
      "did=nothing",
      "did=edit&did=delete",
      "nothing=1",
      "&&&=&==",
    ])
      await expect(`/people?${query}`, 200);
    check(`${name}: the response to an unusual address is a page or a 404`, wrong.length === 0, wrong.join("\n"));
    const page = await ada.open("/people?q=%00"),
      { status } = await ada.request("GET", "/people");
    check(`${name}: the server is still available`, page.page.page.includes("<table") && status === 200);
    page.close();
    for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const got = await ada.request(method, "/people/2", {
        form: method === "OPTIONS" ? undefined : { "form.do": "save" },
      });
      check(
        `${name}: the response to ${method} isn't a page`,
        got.status === 405 && got.headers.get("allow") === "GET, HEAD, POST",
        got.status,
      );
    }
    const heads = [];
    for (const path of ["/people", "/people/2", "/people/0"])
      heads.push(await ada.request("HEAD", path));
    check(
      `${name}: HEAD has the status of the page`,
      heads.map(({ status, text }) => status + text).join() === "200,200,404",
      heads.map(({ status, text }) => status + text).join(),
    );
    const other = await ada.request("POST", "/people/2/unpublish", {
      form: { "form.version": 1 },
      headers: { origin: "http://evil.example", "sec-fetch-site": "cross-site" },
    });
    check(
      `${name}: a form from another site isn't accepted`,
      other.status === 403 &&
        server.sql("SELECT state FROM person WHERE id = 2")[0][0] === "published",
      other.status,
    );
  },

  async "more choices than are listed, without scripts"(server, name) {
    const { Edda } = await everyone(server);
    server.sql(
      "INSERT INTO person (owner_id, state, name, changed_at) SELECT 3, 'published', 'Reader ' || (one.id * 100 + other.id), one.changed_at FROM person one CROSS JOIN person other WHERE one.id <= 3 AND other.id <= 20",
    );
    const [[reader]] = server.sql("SELECT id FROM person WHERE name = 'Reader 320'"),
      path = "/publications/4/edit",
      first = (await Edda.request("GET", path)).text,
      given = {
        "form.version": hidden(first, "form.version"),
        title: "On long lists",
        "form.find.authors": "reader 320",
      };
    check(
      `${name}: only the first choices are listed`,
      optionsOf(first, "f-authors-add").length < 50 && first.includes("Only the first 50 are listed."),
      optionsOf(first, "f-authors-add").length,
    );
    const press = async (what, more = {}) =>
      (await Edda.request("POST", path, { form: { ...given, ...more, "form.do": what } })).text;
    const found = await press("show:authors");
    check(
      `${name}: after “Find”, the rows that were found are listed`,
      sorted(optionsOf(found, "f-authors-add")) === reader &&
        found.includes('value="On long lists"') &&
        /<input type="search"[^>]* value="reader 320"/.test(found),
      sorted(optionsOf(found, "f-authors-add")),
    );
    const added = await press("add:authors", { "form.add.authors": reader });
    check(
      `${name}: after “Add”, the row is in the list, and the search is empty`,
      added.includes(`<input type="hidden" name="authors[]" value="${reader}">`) &&
        /<input type="search"[^>]* value=""/.test(added) &&
        !optionsOf(added, "f-authors-add").includes(Number(reader)),
      added.slice(added.indexOf('id="f-authors"'), added.indexOf('id="f-authors"') + 800),
    );
    server.sql("DELETE FROM person WHERE name LIKE 'Reader %'");
  },

  async "more linked rows than are displayed on a page"(server, name) {
    const vera = await visitor(server, 1);
    server.sql(
      "INSERT INTO publication (owner_id, state, title, kind, year, changed_at) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 210) SELECT owner_id, 'published', 'Copy ' || i, kind, year, changed_at FROM n CROSS JOIN publication WHERE id = 4 RETURNING id",
    );
    server.sql(
      "INSERT INTO publication_tag (publication_id, tag_id) SELECT id, 7 FROM publication WHERE title LIKE 'Copy %' RETURNING tag_id",
    );
    const { text } = await vera.request("GET", "/tags/7"),
      [, address, more] = /and <a href="(\/publications[^"]*)">(\d+) more<\/a>/.exec(text) ?? [],
      list = (await vera.request("GET", address ?? "/")).text,
      pages = Number(/Page 1 of (\d+)/.exec(list)?.[1]),
      wanted = Number(
        server.sql(
          "SELECT count(*) FROM publication_tag JOIN publication ON id = publication_id WHERE tag_id = 7 AND state = 'published'",
        )[0][0],
      );
    check(
      `${name}: on the page of a tag, there are 200 publications, and a link to the list of all of them`,
      address === "/publications?tags=7" &&
        Number(more) === wanted - 200 &&
        pages === Math.ceil(wanted / 25),
      `${address} ${more} ${pages} ${wanted}`,
    );
  },
};

process.exit(await onBoth(parts));
