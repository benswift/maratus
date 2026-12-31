// @ts-check
// A note for people who open a deck for the first time in a tab. It explains what this page is, and
// which keys can be used for navigation. It's closed with any key, which also has the usual effect
// in the deck.

const stays = 12_000;

export function greet() {
  // The note isn't displayed in automated browsers.
  if (navigator.webdriver || isKnown(`maratus:greeted:${location.pathname}`)) return;
  const note = document.createElement("div");
  note.className = "deck-greeting";
  note.role = "status";
  document.body.append(note);
  // Screen readers only announce changes in an existing status, so the element is added first.
  requestAnimationFrame(() => {
    note.innerHTML = `<div>
      <p>This is a <strong>reveal.js</strong> slide deck.</p>
      <p>Use <kbd>←</kbd> <kbd>→</kbd> to move through the slides, or press <kbd>?</kbd> for all the shortcuts.</p>
      <p></p>
    </div>`;
    how();
  });

  // After entering an address, the focus is in the address bar until somebody clicks on the page.
  const how = () => {
    const last = note.querySelector("p:last-child");
    if (last)
      last.textContent = document.hasFocus()
        ? "press any key or click to continue"
        : "click to continue";
  };
  const gone = new AbortController();
  const leave = async () => {
    gone.abort();
    note.dataset.leaving = "";
    await Promise.allSettled(note.getAnimations().map((one) => one.finished));
    note.remove();
  };
  const { signal } = gone;
  window.addEventListener("focus", how, { signal });
  for (const type of ["keydown", "pointerdown"]) {
    document.addEventListener(type, leave, { capture: true, signal });
  }
  const late = setTimeout(leave, stays);
  signal.addEventListener("abort", () => clearTimeout(late));
}

/**
 * Whether this function was already called with this name in this tab. If nothing can be stored,
 * the result is always `true`.
 * @param {string} name
 */
function isKnown(name) {
  try {
    const known = sessionStorage.getItem(name) !== null;
    sessionStorage.setItem(name, "yes");
    return known;
  } catch {
    return true;
  }
}
