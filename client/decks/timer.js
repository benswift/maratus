// @ts-check
// A clock that counts down, for something that everybody does on their own for a while.
// `cinchweb/decks` writes it as
//
//     <div class="deck-timer" data-deck-timer="600" role="timer">
//       <span>10:00</span>
//       <div><button value="start">start</button> <button value="reset">reset</button>
//            <button value="60">+1</button> <button value="-60">−1</button></div>
//     </div>

const most = 99 * 60_000;

/** @param {number} time in ms */
const shown = (time) => {
  const seconds = Math.ceil(time / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** @param {Element} element */
export function timer(element) {
  const box = /** @type {HTMLElement} */ (element);
  const whole = Number(box.dataset.deckTimer) * 1000;
  const time = /** @type {HTMLElement} */ (box.querySelector("span"));
  const start = /** @type {HTMLButtonElement} */ (box.querySelector("button[value=start]"));
  let left = whole;
  /** When it reaches zero, if it's running. A clock of its own would go wrong while the page is in
   * the background. @type {number | undefined} */
  let end;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let tick;

  const show = () => {
    if (end !== undefined) left = Math.max(0, end - Date.now());
    if (left === 0) end = undefined;
    const runs = end !== undefined;
    time.textContent = shown(left);
    box.ariaLabel = `${shown(left)} remaining`;
    box.dataset.state = runs ? "running" : left === 0 ? "over" : "waiting";
    start.textContent = runs ? "pause" : "start";
    start.ariaLabel = runs ? "Pause timer" : "Start timer";
    clearTimeout(tick);
    if (runs) tick = setTimeout(show, 200);
  };
  /** @param {string} what */
  const press = (what) => {
    if (what === "start") end = end === undefined && left > 0 ? Date.now() + left : undefined;
    else if (what === "reset") [left, end] = [whole, undefined];
    else {
      left = Math.min(most, Math.max(0, left + Number(what) * 1000));
      if (end !== undefined) end = Date.now() + left;
    }
    show();
  };
  box.addEventListener("click", ({ target }) => {
    if (!(target instanceof HTMLButtonElement)) return;
    // What has passed since the last tick counts, too.
    show();
    press(target.value);
  });
  show();
}
