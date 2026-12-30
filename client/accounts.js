// Scripts for the pages of accounts: passkeys, a checkbox for displaying a password, and a button
// for copying a link. Without these scripts, people can sign in with a password or a link.
const all = (selector) => document.querySelectorAll(selector);
/**
 * Display an element that only works with this script. The space was already reserved for it, so
 * the layout doesn't shift.
 */
const show = (element) => element.removeAttribute("data-needs-script");

// The time at which each form was sent. After a double click, a form would be sent twice, and a
// link can only be used once. The times are deleted when the page is restored from the browser's
// cache.
const sent = new Map();
for (const form of all("form:not([data-passkey])")) {
  form.addEventListener("submit", (event) => {
    if (event.timeStamp - sent.get(form) < 10_000) event.preventDefault();
    else sent.set(form, event.timeStamp);
  });
}
addEventListener("pageshow", ({ persisted }) => persisted && sent.clear());

// Passkeys

/** The current request for a passkey. Browsers only accept one at a time. */
let waiting = new AbortController();

/** Fetch options from the server, request a passkey from the browser, and send it with the form. */
async function ask(form, mediation) {
  waiting.abort();
  waiting = new AbortController();
  const { signal } = waiting;
  const answer = await fetch(form.dataset.passkey, { method: "POST", signal });
  // If this person has to sign in again first, the response is a redirect. After reloading, they're
  // on the page for signing in.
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
  InvalidStateError: "There's already a passkey for your account on this device.",
  SecurityError: "Passkeys can't be used at this address.",
};

/**
 * Offer passkeys in the suggestions for the email address. On the server, a challenge is only valid
 * for ten minutes, so the request is repeated before that.
 */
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
        // This request was replaced by another one after the next click.
        if (error.name === "AbortError") return;
        problem.textContent = reasons[error.name] ?? "That didn't work. Try again.";
        if (signsIn) suggest(form);
      }
    });
    if (signsIn) suggest(form);
  }
}

/**
 * Inform the password manager about passkeys that can't be used any more, and about the current
 * name and email address of the account. Browsers only accept one message at a time.
 */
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
    // The content of other kinds of fields may be stored by the browser. In addition, the same
    // letters can be encoded in different ways, depending on the keyboard.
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

// After a reload, the message for the last action shouldn't be displayed again.
const address = new URL(location.href);
if (address.searchParams.has("did")) {
  for (const name of ["did", "gone"]) address.searchParams.delete(name);
  history.replaceState(history.state, "", address);
}
