// Scripts for the pages of accounts: passkeys, a box that shows a password, and a button that
// copies a link. Without this, people sign in with a password or a link.
const all = (selector) => document.querySelectorAll(selector);
/** Shows what only works with this script. It has kept its place until now, so nothing jumps. */
const show = (element) => element.removeAttribute("data-needs-script");

// The second click of a double one would send a form again, and a link works only once. The browser
// can also bring this page back as it was.
const sent = new Map();
for (const form of all("form:not([data-passkey])")) {
  form.addEventListener("submit", (event) => {
    if (event.timeStamp - sent.get(form) < 10_000) event.preventDefault();
    else sent.set(form, event.timeStamp);
  });
}
addEventListener("pageshow", ({ persisted }) => persisted && sent.clear());

// Passkeys

/** What waits for a passkey at the moment. The browser takes one request at a time. */
let waiting = new AbortController();

/** Get options from the server and a passkey from the browser, and send that with the form. */
async function ask(form, mediation) {
  waiting.abort();
  waiting = new AbortController();
  const { signal } = waiting;
  const answer = await fetch(form.dataset.passkey, { method: "POST", signal });
  // Whoever has to sign in again first is led to the page for that.
  if (answer.redirected) return location.reload();
  if (!answer.ok) throw new Error(answer.statusText);
  const options = await answer.json();
  const passkey = options.rp
    ? await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options), signal })
    : await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options), mediation, signal });
  form.elements.answer.value = JSON.stringify(passkey);
  form.submit();
}

const reasons = {
  NotAllowedError: "Nothing has happened, because the window for passkeys was closed or it took too long.",
  InvalidStateError: "There's a passkey for your account on this device already.",
  SecurityError: "The browser doesn't allow passkeys at this address.",
};

/** Offer passkeys where the browser fills in the address. The server forgets what it has asked
 * after ten minutes, so this asks again before that. */
async function suggest(form) {
  const can = await PublicKeyCredential.getClientCapabilities?.();
  if (!can?.conditionalGet) return;
  const again = setTimeout(() => suggest(form), 540_000);
  ask(form, "conditional").catch(() => clearTimeout(again));
}

for (const form of all("form[data-passkey]")) {
  form.hidden = !globalThis.PublicKeyCredential?.parseCreationOptionsFromJSON;
  if (!form.hidden) {
    const signsIn = form.getAttribute("action") === "/sign-in", problem = form.querySelector(".problem");
    show(form);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      problem.textContent = "";
      try {
        await ask(form);
      } catch (error) {
        // Another click has begun another request.
        if (error.name === "AbortError") return;
        problem.textContent = reasons[error.name] ?? "That didn't work. Try again.";
        if (signsIn) suggest(form);
      }
    });
    if (signsIn) suggest(form);
  }
}

/** Tell the program that keeps the passkeys which of them are of no use any more, and whose they
 * are. The browser takes one message at a time. */
async function tell({ unknown, known }) {
  const send = (kind, what) => globalThis.PublicKeyCredential?.[kind]?.({ rpId: location.hostname, ...what }).catch(() => {});
  if (unknown) await send("signalUnknownCredential", { credentialId: unknown });
  if (!known) return;
  const { userId, name, displayName, allAcceptedCredentialIds } = JSON.parse(known);
  await send("signalAllAcceptedCredentials", { userId, allAcceptedCredentialIds });
  await send("signalCurrentUserDetails", { userId, name, displayName });
}
for (const { dataset } of all("form[data-passkey]")) tell(dataset);

// Passwords and links

for (const box of all("[data-shows]")) {
  const field = document.getElementById(box.dataset.shows);
  show(box.closest("[data-needs-script]"));
  box.addEventListener("change", () => (field.type = box.checked ? "text" : "password"));
  field.form.addEventListener("submit", () => {
    // Browsers keep what was typed into other fields. The same letters can also come as other
    // characters from another keyboard.
    field.type = "password";
    field.value = field.value.normalize("NFC");
  });
}

for (const button of all("[data-copies]")) {
  show(button);
  button.addEventListener("click", async () => {
    const field = document.getElementById(button.dataset.copies);
    field.select();
    await navigator.clipboard.writeText(field.value);
    button.textContent = "Copied";
  });
}

for (const time of all(".page time")) {
  time.textContent = new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(new Date(time.dateTime));
}

// A reload shouldn't say again what has just been done.
const address = new URL(location.href);
if (address.searchParams.has("did")) {
  for (const name of ["did", "gone"]) address.searchParams.delete(name);
  history.replaceState(history.state, "", address);
}
