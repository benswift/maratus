// Sign in to an application with accounts of a simulated atproto network:
//
//     node tests/atproto.mjs PROGRAM sqlite|postgres FOLDER
//
// PROGRAM and FOLDER are the same as for signing-in.mjs. Ada is an admin of the application, and
// Edda and Vera are members.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { atproto } from "./tools/atproto.mjs";
import { browsers, short } from "./tools/browser.mjs";
import { start } from "./tools/server.mjs";

const [program, engine, folder] = process.argv.slice(2);
mkdirSync("build", { recursive: true });
const keys = mkdtempSync("build/atproto."), database = engine === "sqlite" ? `sqlite:${folder}/accounts.db` : `postgres:${folder}`;
process.once("exit", () => rmSync(keys, { recursive: true }));
let failed = 0;
function check(name, found, expected) {
  const fine = expected instanceof RegExp ? expected.test(found) : found === expected;
  if (!fine && !failed++) console.log(`The log until the first failure:\n${server.output()}`);
  console.log(fine ? "ok  " : "FAIL", fine ? name : `${name}: ${found}\n     and not ${expected}`);
}

const person = (letter) => `did:plc:${letter.repeat(24)}`;
const people = { "ada.atproto.org": person("a"), "edda.atproto.org": person("b"), "new.atproto.org": person("c"), "next.atproto.org": person("d") };
const network = await atproto(keys, people), { wrong } = network;

let server;
async function serve(more = [], env = {}) {
  await server?.stop();
  server = await start(program, ["serve", "--port", "0", "--database", database, "--atproto", network.origin, ...more],
    { env: { ...process.env, SSL_CERT_FILE: `${process.cwd()}/${network.trusted}`, ...env } });
}
await serve();
const browser = browsers(() => new URL(server.address).port);
const linkFor = (email) => new URL(spawnSync(program, ["link", email, "--database", database], { encoding: "utf8" }).stdout).pathname;

/** Wait on the page of the attempt until there is another response than "Waiting". */
async function wait(visitor) {
  for (let time = 0; time < 600; time++) {
    const page = await visitor.get("/sign-in/atproto");
    if (!page.headers.refresh) return page;
    await pause(50);
  }
  throw new Error("still waiting");
}

/** Whether all tokens are revoked. This can happen up to a few seconds after somebody has signed in. */
async function revoked() {
  for (let time = 0; network.tokens.size && time < 200; time++) await pause(50);
  return network.tokens.size === 0;
}

/** Enter a handle. The result is the response after the first step. */
async function begin(visitor, called, { at = "/sign-in/atproto", ...form } = {}) {
  const sent = await visitor.post(at, { called, ...form });
  return sent.to === "/sign-in/atproto" ? wait(visitor) : sent;
}
const path = (address) => { const { pathname, search } = new URL(address); return pathname + search; };

/** Sign in completely. `change` is for the simulated server, and `edit` for the redirect. */
async function through(visitor, called, { change, edit = (back) => back, ...form } = {}) {
  const away = await begin(visitor, called, form);
  if (!away.to?.startsWith(network.origin)) return away;
  const back = await visitor.get(path(edit(network.signIn(away.to, change))));
  return back.to === "/sign-in/atproto" ? wait(visitor) : back;
}
const noAnswer = "422 The server of your account didn't respond as expected. Try again, or sign in another way.";
const notFound = (called) => `422 There's no account with the handle ${called}. Check the spelling, or try again in a few minutes if you've only just changed it.`;

// Handles

const edda = browser();
{
  check("the form", (await edda.get("/sign-in")).text, /<form method="post" action="\/sign-in\/atproto"/);
  for (const called of ["", "ada", "ada atproto", "ada.local", "ada.example", "-a.org", "a..org", "127.0.0.1", "ada.org/x", "ada.org:80", "ada@atproto.org", "a.org?x", `${"a".repeat(64)}.org`])
    check(`“${called.slice(0, 20)}”`, short(await begin(browser(), called)), "422 This isn't a complete handle. It has at least one dot, as in ada.bsky.social.");
  check("a handle that doesn't exist", short(await begin(edda, "nobody.atproto.org")), notFound("nobody.atproto.org"));
  check("the handle is still in the form", (await wait(edda)).text, /value="nobody\.atproto\.org" id="f-called"/);
}

// An account that hasn't been added, and adding it

{
  const nobody = "422 No account here belongs to ada.atproto.org yet. Sign in another way first, and add it on the page of your account.";
  check("an account that hasn't been added", short(await through(browser(), "ada.atproto.org")), nobody);
  check("adding it without being signed in", short(await browser().post("/account/atproto", { called: "ada.atproto.org" })), "303 /sign-in?to=%2Faccount");
  await edda.open(linkFor("edda@example.org"));
  check("adding it", short(await through(edda, " @Edda.atproto.org", { at: "/account/atproto" })), "303 /account?did=atproto");
  const page = await edda.get("/account?did=atproto");
  check("it's on the page", page.text, /edda\.atproto\.org, added <time[^>]*>[^<]+<\/time>, never used/);
  check("the message", page.why, "You can sign in with this atproto account from now on.");
  check("adding it again", short(await through(edda, "edda.atproto.org", { at: "/account/atproto" })), "422 edda.atproto.org has already been added.");
  const ada = browser();
  await ada.open(linkFor("ada@example.org"));
  check("adding it to another account", short(await through(ada, "edda.atproto.org", { at: "/account/atproto" })), "422 edda.atproto.org belongs to another account here.");

  const other = browser(), begun = await begin(other, "edda.atproto.org", { to: "/?a=1&b=2" });
  check("the first redirect", begun.to, /^https:\/\/localhost:\d+\/authorize\?client_id=http%3A%2F%2Flocalhost%3Fredirect_uri%3Dhttp%253A%252F%252F127\.0\.0\.1%253A\d+%252Fsign-in%252Fatproto%252Freturn%26scope%3Datproto&request_uri=urn%3A/);
  check("nobody is signed in yet", await other.who(), "/sign-in");
  check("going back in the browser", short(await other.get("/sign-in/atproto")), "303 /sign-in?to=%2F%3Fa%3D1%26b%3D2");
  const back = path(network.signIn(begun.to));
  check("coming back", short(await other.get(back)), "303 /sign-in/atproto");
  const done = await wait(other);
  check("signing in", short(done), "303 /?a=1&b=2");
  check("the tokens, which aren't used", await revoked(), true);
  check("its cookies", done.cookies.join("\n"), /^session=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600\nsession-recent=[0-9a-f]{64}; .*\nattempt=; .*Max-Age=0$/);
  check("Edda is signed in", await other.who(), "Edda");
  check("the time of the last use", (await other.get("/account")).text, /edda\.atproto\.org, added .*, last used <time/);
  check("the address of the redirect again", short(await other.get(back)), "303 http://localhost" + `:${new URL(server.address).port}${back}`);
  check("signing in again after a redirect to another site", short(await through(browser(), "edda.atproto.org", { to: "https://example.org" })), "303 /");
  // The tokens of the previous attempts are still being revoked, with the value until now.
  await revoked();
  network.renew();
  check("after the server requires another value in signatures", short(await through(browser(), "edda.atproto.org")), "303 /");

  await other.get("/active/2/no");
  check("an inactive account", short(await through(browser(), "edda.atproto.org")), "422 Your account isn't active at the moment.");
  await other.get("/active/2/yes");
  check("signed out while adding", await (async () => {
    const gone = browser();
    await gone.open(linkFor("vera@example.org"));
    const away = await begin(gone, "ada.atproto.org", { at: "/account/atproto" });
    await gone.post("/sign-out");
    await gone.get(path(network.signIn(away.to)));
    return short(await wait(gone));
  })(), "303 /sign-in?to=%2Fsign-in%2Fatproto");
}

// Others who want to sign in as Edda

{
  const attack = async (name, options, expected) => {
    const visitor = browser();
    check(name, short(await through(visitor, "edda.atproto.org", options)), expected);
    check(`${name}: nobody is signed in`, await visitor.who(), "/sign-in");
  };
  const again = "422 That didn't work. Try again.", set = (name, value) => (back) => (back.searchParams.set(name, value), back);
  await attack("another account than the one that was asked for", { change: { did: person("a") } }, "422 You've signed in with another account there, and not with edda.atproto.org.");
  await attack("another state", { edit: set("state", "x") }, again);
  await attack("no state", { edit: set("state", "") }, again);
  await attack("another issuer", { edit: set("iss", "https://example.org") }, again);
  await attack("no issuer", { edit: (back) => (back.searchParams.delete("iss"), back) }, again);
  await attack("another code", { edit: set("code", "x") }, noAnswer);
  await attack("cancelling", { change: { error: "access_denied" } }, "422 You've cancelled signing in with edda.atproto.org.");
  await attack("another error", { change: { error: "server_error" } }, noAnswer);

  // Somebody signs in, and has another person open the address of the redirect.
  const theirs = browser(), away = await begin(theirs, "edda.atproto.org"), back = path(network.signIn(away.to));
  const mine = browser({ origin: "https://lunch.example.org" });
  check("the redirect in another browser", short(await mine.get(back)), "422 That took too long. Try again.");
  await begin(mine, "ada.atproto.org");
  check("the redirect during another attempt", short(await mine.get(back)), again);
  check("the right browser can still continue", short(await theirs.get(back)), "303 /sign-in/atproto");
  check("and is signed in", short(await wait(theirs)), "303 /");
  const copy = browser({ jar: new Map([["attempt", "0".repeat(64)]]) });
  check("an unknown token", short(await copy.get("/sign-in/atproto")), "422 That took too long. Try again.");
}

// Servers that respond wrongly

{
  const as = (json) => (usual) => ({ ...usual, json: { ...usual.json, ...json } });
  const about = (json) => ({ "oauth-authorization-server": as(json) });
  const plc = (json) => ({ plc: as(json) });
  const cases = [
    ["the handle isn't in the document", plc({ alsoKnownAs: ["at://ada.atproto.org"] }), notFound("edda.atproto.org")],
    ["the handle is only the second one", plc({ alsoKnownAs: ["at://ada.atproto.org", "at://edda.atproto.org"] }), notFound("edda.atproto.org")],
    ["no handle", plc({ alsoKnownAs: [] }), notFound("edda.atproto.org")],
    ["the document of somebody else", plc({ id: person("a") })],
    ["no server", plc({ service: [] })],
    ["a server without encryption", plc({ service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "http://localhost" }] })],
    ["a server with a path", plc({ service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: `${network.origin}/x` }] })],
    ["a server that isn't an address", plc({ service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: 7 }] })],
    ["several accounts for a handle", { dns: as({ Answer: [person("a"), person("b")].map((one) => ({ type: 16, data: `"did=${one}"` })) }) }, notFound("edda.atproto.org")],
    ["an invalid account for a handle", { dns: as({ Answer: [{ type: 16, data: '"did=did:plc:../x"' }] }) }, notFound("edda.atproto.org")],
    ["a record of another type", { dns: as({ Answer: [{ type: 5, data: `"did=${person("b")}"` }] }) }, notFound("edda.atproto.org")],
    ["two servers for signing in", { "oauth-protected-resource": as({ authorization_servers: [network.origin, network.origin] }) }],
    ["a redirect", { "oauth-protected-resource": (usual) => ({ ...usual, status: 302, headers: { Location: `${network.origin}/.well-known/oauth-protected-resource` } }) }],
    ["another issuer", about({ issuer: "https://example.org" })],
    ["no pushed requests", about({ require_pushed_authorization_requests: false })],
    ["no issuer in responses", about({ authorization_response_iss_parameter_supported: false })],
    ["no S256", about({ code_challenge_methods_supported: ["plain"] })],
    ["a page that isn't on the web", about({ authorization_endpoint: "javascript:alert(1)" })],
    ["a page with a line break", about({ authorization_endpoint: "https://example.org/\r\nSet-Cookie: a=b" })],
    ["a refused request", { par: (usual) => ({ ...usual, status: 400, json: { error: "invalid_client" } }) }],
    ["always another nonce", { par: (usual) => ({ ...usual, status: 400, json: { error: "use_dpop_nonce" } }) }],
    ["no nonce", { par: (usual) => ({ ...usual, headers: {} }) }],
    ["no confirmation", { token: as({ sub: undefined }) }, "422 You've signed in with another account there, and not with edda.atproto.org."],
    ["another scope", { token: as({ scope: "email" }) }],
    ["another type of token", { token: as({ token_type: "Bearer" }) }],
    ["no JSON", { plc: (usual) => ({ ...usual, json: undefined }) }],
    ["a very long response", { plc: (usual) => ({ ...usual, json: "x".repeat(100_000) }) }],
    ["deep JSON", { plc: (usual) => ({ ...usual, json: Array.from({ length: 5_000 }).reduce((inner) => [inner], []) }) }],
  ];
  for (const [name, change, expected = noAnswer] of cases) {
    Object.assign(wrong, change);
    const visitor = browser();
    check(name, short(await through(visitor, "edda.atproto.org")), expected);
    check(`${name}: nobody is signed in`, await visitor.who(), "/sign-in");
    for (const one of Object.keys(change)) delete wrong[one];
  }

  check("all tokens until now are revoked", await revoked(), true);
  // The last process has to end as well before others are counted below.
  await pause(500);

  // Nobody else has to wait for a slow server.
  wrong.plc = (usual) => ({ ...usual, wait: 3000 });
  const slow = browser(), sent = await slow.post("/sign-in/atproto", { called: "edda.atproto.org" }), waiting = await slow.get("/sign-in/atproto");
  check("the page while waiting", [sent.to, waiting.status, waiting.headers.refresh, /<p role="status">(.*?)<\/p>/.exec(waiting.text)?.[1]].join(), "/sign-in/atproto,200,1,Waiting for the server of edda.atproto.org…");
  const before = performance.now();
  for (let time = 0; time < 20; time++) await browser().get("/sign-in");
  check("other pages in the meantime", performance.now() - before < 1000, true);
  if (process.platform === "linux") {
    const children = readdirSync("/proc").filter((one) => /^\d+$/.test(one)).filter((one) => {
      try { return readFileSync(`/proc/${one}/stat`, "utf8").replace(/.*\) /, "").split(" ")[1] === String(server.pid); } catch { return false; }
    });
    const inherited = children.flatMap((one) => readdirSync(`/proc/${one}/fd`).filter((file) => Number(file) > 2).map((file) => { try { return readlinkSync(`/proc/${one}/fd/${file}`); } catch { return ""; } }));
    const own = readdirSync(`/proc/${server.pid}/fd`).map((file) => { try { return readlinkSync(`/proc/${server.pid}/fd/${file}`); } catch { return ""; } });
    // The first three are the output of the test.
    check("a separate process", children.length, 1);
    check("no connections of the server are open in it", inherited.filter((one) => one.startsWith("socket:") && own.includes(one)).length, 0);
  }
  const many = await Promise.all(Array.from({ length: 20 }, () => browser().post("/sign-in/atproto", { called: "ada.atproto.org" })));
  check("many attempts at the same time", many.filter((one) => one.to).length, 15);
  check("the message for the others", short(many.find((one) => !one.to)), "422 Many people are signing in at the moment. Try again in a few seconds.");
  check("the slow attempt", (await wait(slow)).to, /^https:\/\/localhost/);
  delete wrong.plc;
  await pause(4000);
  check("after that", (await begin(browser(), "ada.atproto.org")).to, /^https:\/\/localhost/);
}

// Servers on which tokens can't be revoked, or only slowly

{
  const signIn = async (name) => {
    const visitor = browser(), before = performance.now();
    check(name, short(await through(visitor, "edda.atproto.org")), "303 /");
    check(`${name}: somebody is signed in`, await visitor.who(), "Edda");
    check(`${name}: without a wait`, performance.now() - before < 6000, true);
  };
  wrong["oauth-authorization-server"] = (usual) => ({ ...usual, json: { ...usual.json, revocation_endpoint: undefined } });
  await signIn("no address for revoking tokens");
  delete wrong["oauth-authorization-server"];
  check("the tokens are still valid", network.tokens.size, 2);
  network.tokens.clear();

  // The response to the first request only contains the value that is required in signatures.
  wrong.revoke = (usual) => (usual.status === 200 ? { ...usual, wait: 9000 } : usual);
  await signIn("tokens that are revoked slowly");
  check("they're revoked", await revoked(), true);
  wrong.revoke = (usual) => (usual.status === 200 ? { ...usual, status: 503 } : usual);
  await signIn("an error instead");
  const logged = /A token of an atproto account couldn't be revoked: the status of https:\/\/localhost:\d+\/revoke is 503/;
  for (let time = 0; !logged.test(server.output()) && time < 200; time++) await pause(50);
  check("the error is in the log", logged.test(server.output()), true);
  delete wrong.revoke;
}

// The metadata, removing the account, and signing up

{
  const site = browser({ origin: "https://lunch.example.org" }), metadata = JSON.parse((await site.get("/sign-in/atproto/client.json")).text);
  check("the metadata", `${metadata.client_id} ${metadata.client_name} ${metadata.redirect_uris}`,
    "https://lunch.example.org/sign-in/atproto/client.json Lunch https://lunch.example.org/sign-in/atproto/return");
  const over = await through(site, "edda.atproto.org");
  check("signing in over HTTPS", short(over), "303 /");
  check("its token is revoked", await revoked(), true);
  check("the cookies over HTTPS", over.cookies.map((one) => one.replace(/=.*?;/, ";")).join("\n"), /^(__Host-[\w-]+; Secure; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+\n?){3}$/);
  const remove = `/account/atproto/${encodeURIComponent(people["edda.atproto.org"])}/remove`;
  check("removing the only way to sign in", short(await edda.post(remove)), /^(422 This is the only way|303 \/sign-in)/);
  await edda.open(linkFor("edda@example.org"));
  await edda.post("/account/password", { password: "four yellow bicycles" });
  check("removing it", short(await edda.post(remove)), "303 /account?did=no-atproto");
  check("signing in after that", short(await through(browser(), "edda.atproto.org")), /^422 No account here/);

  await serve(["--open"]);
  const fresh = browser();
  check("signing up", short(await through(fresh, "new.atproto.org")), "303 /");
  check("the new account", (await fresh.get("/")).text, /You are new\.atproto\.org, a member/);
  const page = await fresh.get("/account");
  check("its page", [/<p>([^<]*)<\/p>/.exec(page.text)?.[1], page.text.includes("New password"), page.text.includes(".invalid")].join(), "new.atproto.org,false,false");
  check("removing it there", short(await fresh.post(`/account/atproto/${encodeURIComponent(people["new.atproto.org"])}/remove`)), /^422 This is the only way/);
  const later = browser();
  people["renamed.atproto.org"] = people["new.atproto.org"];
  delete people["new.atproto.org"];
  check("signing in after a new handle", short(await through(later, "renamed.atproto.org")), "303 /");
  check("it's the same account", (await later.get("/")).text, /You are new\.atproto\.org/);
}

// The checks of certificates and addresses

{
  await serve([], { SSL_CERT_FILE: `${process.cwd()}/${network.unknown}` });
  check("a certificate of an unknown authority", short(await begin(browser(), "edda.atproto.org")), notFound("edda.atproto.org"));
  await serve(["--strict"]);
  check("a private address", short(await begin(browser(), "edda.atproto.org")), notFound("edda.atproto.org"));
}

check("mistakes in the requests", network.problems.join(), "the code isn't valid");
await server.stop();
network.stop();
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
