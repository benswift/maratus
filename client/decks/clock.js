// @ts-check
// The time, for a speaker without a second screen. T shows it in a corner, and hides it again.

/** @param {{ addKeyBinding(key: object, act: () => void): void }} deck Reveal, once it's ready */
export function clock(deck) {
  const time = document.createElement("div");
  time.className = "deck-clock";
  time.hidden = true;
  // Nobody has to hear every minute.
  time.ariaHidden = "true";
  document.body.append(time);

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let next;
  const show = () => {
    clearTimeout(next);
    if (time.hidden) return;
    const now = new Date();
    time.textContent = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    // A little after the minute, because a timer can be early
    next = setTimeout(show, 60_050 - (now.getSeconds() * 1000 + now.getMilliseconds()));
  };
  deck.addKeyBinding({ keyCode: 84, key: "T", description: "Clock" }, () => {
    time.hidden = !time.hidden;
    show();
  });
  // Timers wait while the computer sleeps.
  document.addEventListener("visibilitychange", show);
}
