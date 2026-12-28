// `cinchweb slides check` runs this in a deck that's open in Chrome, in a window of the size of a
// slide. It goes through the slides and gives what doesn't fit on them, in pixels of a slide,
// which is 1280 wide and 720 high.
async function fit() {
  // Nobody sees less than this.
  const slack = 4;
  const pause = (time) => new Promise((done) => setTimeout(done, time));
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  for (let i = 0; !document.querySelector(".reveal.ready"); i++) {
    if (i === 200) return { problem: "no slides came up within ten seconds" };
    await pause(50);
  }

  const names = {
    UL: "a list",
    OL: "a list",
    DL: "a list",
    PRE: "a block of code",
    TABLE: "a table",
    BLOCKQUOTE: "a quote",
    FIGURE: "a figure",
    P: "a paragraph",
  };
  const nameOf = (element) =>
    names[element.tagName] ??
    (/^H\d$/.test(element.tagName) ? "a heading" : `<${element.tagName.toLowerCase()}>`);
  const isEmpty = ({ width, height }) => width <= 1 || height <= 1;
  const number = (text) => Number.parseFloat(text) || 0;
  /** How far a box sticks out of a place, on the side where that's most. */
  const beyond = (box, room) =>
    [
      { side: "bottom", by: box.bottom - room.bottom },
      { side: "top", by: room.top - box.top },
      { side: "right", by: box.right - room.right },
      { side: "left", by: room.left - box.left },
    ].reduce((one, other) => (other.by > one.by ? other : one));
  const outside = {
    bottom: (by) => `ends ${by} px too low`,
    top: (by) => `starts ${by} px too high`,
    right: (by) => `goes ${by} px too far to the right`,
    left: (by) => `goes ${by} px too far to the left`,
  };
  const cutOff = {
    bottom: (by) => `hides the last ${by} px of what's in it`,
    top: (by) => `hides the first ${by} px of what's in it`,
    right: (by) => `hides ${by} px on its right side`,
    left: (by) => `hides ${by} px on its left side`,
  };

  /** What's inside of the padding: where text can be on a slide, or in the half of one that has a
   * picture on its other side. */
  const roomOf = (element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      left: left + number(style.paddingLeft),
      top: top + number(style.paddingTop),
      right: right - number(style.paddingRight),
      bottom: bottom - number(style.paddingBottom),
    };
  };
  /** Something with a place of its own may be in the margin, but not outside of the slide. */
  const isPlaced = (element, slide) => {
    for (let one = element; one !== slide; one = one.parentElement) {
      if (one.matches(".split-layout, .split-content")) return false;
      if (["absolute", "fixed"].includes(getComputedStyle(one).position)) return true;
    }
    return false;
  };
  /** The one of which most is out of place, or undefined if everything has its place. */
  const worst = (found) =>
    found.filter(({ by }) => by > slack).sort((one, other) => other.by - one.by)[0];

  const texts = "h1, h2, h3, h4, h5, h6, p, ul, ol, dl, pre, table, blockquote";
  /** The box of a text, as wide as its words, because a long line can leave the box that it's in.
   * Their height is that of the font, which can be more than that of the line. The ground behind
   * a text may go up to the edge of the slide. */
  const boxOf = (element) => {
    const box = roomOf(element);
    const words = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let one; (one = words.nextNode());) {
      if (one.data.trim() === "" || one.parentElement.closest(texts) !== element) continue;
      const range = document.createRange();
      range.selectNodeContents(one);
      const around = range.getBoundingClientRect();
      if (isEmpty(around)) continue;
      box.left = Math.min(box.left, around.left);
      box.right = Math.max(box.right, around.right);
    }
    return box;
  };
  const measure = (slide) => {
    const inside = [...slide.querySelectorAll("*")].filter(
      (one) => !one.closest("svg, .notes") && !isEmpty(one.getBoundingClientRect()),
    );
    const tooFar = worst(
      inside
        .filter((one) => one.matches(texts))
        .map((one) => {
          const room = isPlaced(one, slide)
            ? slide.getBoundingClientRect()
            : roomOf(one.closest(".split-content") ?? slide);
          const { side, by } = beyond(boxOf(one), room);
          return { by, what: `${nameOf(one)} ${outside[side](Math.round(by))}` };
        }),
    );
    const boxes = inside.filter((one) => {
      const { overflowX, overflowY } = getComputedStyle(one);
      return overflowX !== "visible" || overflowY !== "visible";
    });
    const hidden = worst(
      boxes.map((one) => {
        const { left, top } = one.getBoundingClientRect();
        const room = {
          left: left + one.clientLeft,
          top: top + one.clientTop,
          right: left + one.clientLeft + one.clientWidth,
          bottom: top + one.clientTop + one.clientHeight,
        };
        const content = document.createRange();
        content.selectNodeContents(one);
        const box = content.getBoundingClientRect();
        const { side, by } = isEmpty(box) ? { side: "top", by: 0 } : beyond(box, room);
        return { by, what: `${nameOf(one)} ${cutOff[side](Math.round(by))}` };
      }),
    );
    const scrolls = worst(
      boxes.map((one) => {
        const { overflowX, overflowY } = getComputedStyle(one);
        const can = (value) => value === "auto" || value === "scroll";
        const by = Math.max(
          can(overflowY) ? one.scrollHeight - one.clientHeight : 0,
          can(overflowX) ? one.scrollWidth - one.clientWidth : 0,
        );
        return { by, what: `${nameOf(one)} has a scrollbar` };
      }),
    );
    // One below other things only gets the room that they leave.
    const small = [...slide.querySelectorAll(".picture img")].find(
      ({ height, naturalHeight }) => height < 60 && naturalHeight > 60,
    );
    return [
      tooFar?.what,
      hidden?.what ?? scrolls?.what,
      small &&
        `a picture is only ${Math.round(small.height)} px high, because there's no more room`,
    ].filter(Boolean);
  };

  const slides = [...document.querySelectorAll(".reveal .slides > section")];
  const wrong = [];
  for (const [i, slide] of slides.entries()) {
    location.hash = `#/${i + 1}`;
    while (!slide.matches(".present")) await pause(2);
    await Promise.all(
      [...slide.querySelectorAll("img")].map((one) => one.decode().catch(() => {})),
    );
    await document.fonts.ready;
    await frame();
    await frame();
    // What comes in with an animation is only in its place at the end of it.
    for (const one of document.getAnimations())
      if (one.effect?.getComputedTiming().endTime !== Infinity) one.finish();
    const heading = slide.querySelector("h1, h2, h3")?.cloneNode(true);
    heading?.querySelectorAll("[aria-hidden=true]").forEach((one) => one.remove());
    const title = heading?.textContent.replaceAll(/\s+/g, " ").trim() ?? "";
    for (const what of measure(slide)) wrong.push({ slide: i + 1, title, what });
  }
  return { slides: slides.length, wrong };
}
