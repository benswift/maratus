// @ts-check
// What every deck runs. The page has its slides in `.reveal > .slides`, as `cinchweb/decks` writes
// them. Reveal shows them, and the other files here add a whiteboard, a clock, timers, and a note
// for whoever opens a deck for the first time.
//
// Another script can follow the deck without knowing Reveal. The document gets the event
// `cinchweb:slide` for the first slide and for each one after it, with these details:
// `{ index, total, id, title }`. The first slide has the index 1, as in its address.

import { board } from "./board.js";
import { clock } from "./clock.js";
import { greet } from "./greeting.js";
import Notes from "./reveal/notes.js";
import Reveal from "./reveal/reveal.js";
import { timer } from "./timer.js";

const asked = new URLSearchParams(location.search);

// A slide with `_if: name` is only for an address with `?name`. It's gone before Reveal counts.
for (const slide of document.querySelectorAll("section[data-deck-if]")) {
  if (!asked.has(slide.getAttribute("data-deck-if") ?? "")) slide.remove();
}

/** Reveal itself, for a script that needs more than the event: https://revealjs.com/api/ */
export const deck = new Reveal({
  width: 1280,
  height: 720,
  margin: 0,
  maxScale: 4,
  display: "grid",
  center: true,
  hash: true,
  hashOneBasedIndex: true,
  navigationMode: "linear",
  controls: false,
  transition: "none",
  // How many slides on both sides of this one have their pictures and films ready
  viewDistance: 10,
  // A slide has a fixed size. What hangs over its edge is there for its looks, and shouldn't make
  // another page in print.
  pdfMaxPagesPerSlide: 1,
  scrollActivationWidth: null,
  plugins: [Notes],
});

/** When the deck shows its first slide. */
export const ready = deck.initialize().then(() => {
  document.querySelectorAll("[data-deck-timer]").forEach(timer);
  board(deck);
  clock(deck);
  // The speaker's window has the deck in it twice, and nobody watches one that's being printed.
  if (deck.isSpeakerNotes() || deck.isPrintView()) return;
  greet();
  tell();
  deck.on("slidechanged", tell);
});

function tell() {
  const slide = deck.getCurrentSlide();
  const heading = document.createElement("div");
  heading.append(
    ...(slide.querySelector("h1, h2, h3, h4, h5, h6")?.cloneNode(true).childNodes ?? []),
  );
  // A screen reader leaves these out too, such as the sign of a link to the heading.
  heading.querySelectorAll("[aria-hidden=true]").forEach((part) => part.remove());
  const detail = {
    index: deck.getIndices().h + 1,
    total: deck.getTotalSlides(),
    id: slide.id || undefined,
    title: heading.textContent.replaceAll(/\s+/g, " ").trim() || undefined,
  };
  document.dispatchEvent(new CustomEvent("cinchweb:slide", { detail }));
}

// A screen that goes dark is no use in the middle of a talk. Browsers let go of it when the page
// is hidden, and may refuse, which leaves things as they were.
/** @type {WakeLockSentinel | undefined} */
let awake;
const stayAwake = async () => {
  const talking = document.fullscreenElement && document.visibilityState === "visible";
  if (!talking) await awake?.release();
  else if (awake?.released ?? true) {
    awake = await navigator.wakeLock?.request("screen").catch(() => undefined);
  }
};
document.addEventListener("fullscreenchange", stayAwake);
document.addEventListener("visibilitychange", stayAwake);
