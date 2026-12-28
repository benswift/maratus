// @ts-check
// A note for whoever opens a deck for the first time in a tab. It says what this page is, and
// which keys go through it. Any key sends it away, and still does what it does in the deck.

const stays = 12_000;

export function greet() {
  // A program that drives a browser knows its way.
  if (navigator.webdriver || isKnown(`cinchweb:greeted:${location.pathname}`)) return;
  const note = document.createElement("div");
  note.className = "deck-greeting";
  note.role = "status";
  document.body.append(note);
  // A screen reader says what changes in a status, so it has to be there first.
  requestAnimationFrame(() => {
    note.innerHTML = `<div>
      <p>This is a <strong>reveal.js</strong> slide deck.</p>
      <p>Use <kbd>←</kbd> <kbd>→</kbd> to move through the slides, or press <kbd>?</kbd> for all the shortcuts.</p>
      <p></p>
    </div>`;
    how();
  });

  // After somebody types an address, keys go to the address bar until they click on the page.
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

/** Whether this was asked before in this tab. Without a place to remember it, it always was.
 * @param {string} name */
function isKnown(name) {
  try {
    const known = sessionStorage.getItem(name) !== null;
    sessionStorage.setItem(name, "yes");
    return known;
  } catch {
    return true;
  }
}
