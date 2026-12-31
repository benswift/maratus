// @ts-check
// The time, for speakers without a second screen. It's displayed in a corner with T, and hidden
// again with the same key.

/**
 * @param {{ addKeyBinding(key: object, act: () => void): void }} deck The instance of Reveal, after
 *   initialisation
 */
export function clock(deck) {
  const time = document.createElement("div");
  time.className = "deck-clock";
  time.hidden = true;
  // The time shouldn't be announced by screen readers every minute.
  time.ariaHidden = "true";
  document.body.append(time);

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let next;
  const show = () => {
    clearTimeout(next);
    if (time.hidden) return;
    const now = new Date();
    time.textContent = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    // Slightly after the start of the next minute, because timers can be early
    next = setTimeout(show, 60_050 - (now.getSeconds() * 1000 + now.getMilliseconds()));
  };
  deck.addKeyBinding({ keyCode: 84, key: "T", description: "Clock" }, () => {
    time.hidden = !time.hidden;
    show();
  });
  // Timers are suspended while the computer is asleep.
  document.addEventListener("visibilitychange", show);
}
