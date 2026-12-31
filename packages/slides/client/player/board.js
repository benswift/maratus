// @ts-check
// The whiteboard. W opens a board for drawing, and Shift W a transparent layer over the current
// slide. The state of the drawing and the functions of the keys are defined in `ink.js`, and the
// drawing is displayed here.
//
// In CSS, the colour of the board can be set with `--deck-board`, a picture on the board with
// `--deck-board-image`, and a list of up to six colours for the pens with `--deck-inks`. With a
// colour such as `light-dark(A, B)`, A is used on a light board and on slides with dark text, and B
// on all others. Whether the board is light or dark depends on the `color-scheme` of `.deck-board`.

import { getStroke } from "./freehand/freehand.js";
import * as ink from "./ink.js";

/**
 * @import { Drawing, Point, Stroke } from "./ink.js"
 * @typedef {{
 *   getScale(): number, getSlidesElement(): HTMLElement, getIndices(): { h: number, v: number },
 *   getCurrentSlide(): HTMLElement,
 *   isOverview(): boolean, toggleOverview(on: boolean): void,
 *   registerKeyboardShortcut(key: string, what: string): void,
 *   on(event: string, act: () => void): void,
 * }} Deck The part of Reveal's API that is used here
 */

/** @param {Deck} deck The instance of Reveal, after initialisation */
export function board(deck) {
  const layer = document.createElement("div");
  layer.className = "deck-board";
  layer.role = "application";
  layer.hidden = true;
  const canvas = document.createElement("canvas");
  const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  const pens = document.createElement("div");
  pens.className = "deck-pens";
  pens.role = "group";
  pens.ariaLabel = "Pens";
  layer.append(canvas, pens);
  document.body.append(layer);

  let drawing = ink.nothing;

  // The pens

  /** @param {string} label @param {[string, string]} style @param {{ ink: number } | { brush: number }} pen */
  const button = (label, [property, value], pen) => {
    const one = document.createElement("button");
    one.type = "button";
    one.ariaLabel = label;
    one.style.setProperty(property, value);
    one.addEventListener("click", () => change(ink.choose(pen)));
    pens.append(one);
    return one;
  };
  const look = getComputedStyle(layer);
  const inks = inList(look.getPropertyValue("--inks"))
    .slice(0, ink.mostInks)
    .map((colour, i) => button(`Colour ${i + 1}`, ["background-color", colour], { ink: i }));
  /** The computed colours of the pens on the current surface. @type {string[]} */
  let colours = [];
  const brushes = ink.brushes.map(({ name, width, fades }, i) => {
    const one = button(name, ["--width", `${width}px`], { brush: i });
    one.className = fades ? "brush laser" : "brush";
    return one;
  });
  const keys = document.createElement("p");
  pens.append(keys);

  // Display

  /** @param {(drawing: Drawing) => Drawing} by */
  function change(by) {
    drawing = by(drawing);
    if (!drawing.open) stopFilm();
    const onSlide = drawing.surface === "slide";
    layer.hidden = !drawing.open;
    layer.dataset.surface = drawing.surface;
    layer.ariaLabel = onSlide ? "Drawing on the slide" : "Whiteboard";
    // The text on a slide is readable on the background, so the colours of the pens depend on the
    // colour of the text.
    const scheme = !onSlide
      ? ""
      : isLight(getComputedStyle(deck.getCurrentSlide()).color)
        ? "dark"
        : "light";
    inks.forEach((one, i) => {
      one.style.colorScheme = scheme;
      one.ariaPressed = String(i === drawing.ink);
    });
    colours = inks.map((one) => getComputedStyle(one).backgroundColor);
    brushes.forEach((one, i) => (one.ariaPressed = String(i === drawing.brush)));
    layer.dataset.scheme = scheme;
    const first = inks.length + 1;
    keys.innerHTML = [
      ...(inks.length > 1 ? [[`1–${inks.length}`, "colour"]] : []),
      [`${first}–${first + 1}`, "size"],
      [first + 2, "laser"],
      ["Z", "undo"],
      ["C", "clear"],
      ["D", "save"],
      onSlide ? ["W", "board"] : ["⇧W", "annotate"],
      [onSlide ? "Esc" : "W", "close"],
    ]
      .map(([key, what]) => `<span><kbd>${key}</kbd> ${what}</span>`)
      .join(" ");
    later();
  }

  let frame = 0;
  const later = () => {
    frame ||= requestAnimationFrame(() => paint());
  };

  /** @param {{ laser?: boolean }} [given] */
  function paint({ laser = true } = {}) {
    cancelAnimationFrame(frame);
    frame = 0;
    const [width, height] = [layer.clientWidth, layer.clientHeight].map((size) =>
      Math.round(size * devicePixelRatio),
    );
    if (canvas.width === width && canvas.height === height) context.reset();
    else Object.assign(canvas, { width, height });
    // The coordinates of points are in units of the slide, so drawings are scaled with the slide.
    const corner = deck.getSlidesElement().getBoundingClientRect();
    const scale = deck.getScale();
    context.scale(devicePixelRatio, devicePixelRatio);
    context.translate(corner.left, corner.top);
    context.scale(scale, scale);
    pens.style.setProperty("--scale", String(scale));
    /** @param {Stroke} stroke */
    const put = (stroke) => {
      context.fillStyle = colours[stroke.ink];
      context.fill(outline(stroke));
    };
    ink.strokes(drawing).forEach(put);
    if (drawing.stroke && (laser || !ink.isLaser(drawing.stroke))) put(drawing.stroke);
    if (!laser) return;
    context.globalAlpha = ink.glow(drawing, performance.now());
    if (context.globalAlpha === 0) drawing = { ...drawing, laser: [] };
    drawing.laser.forEach(put);
    if (drawing.laser.length > 0) later();
  }

  // Saving a picture

  /** @type {Promise<HTMLVideoElement | undefined> | undefined} */
  let film;
  /**
   * A slide can't be rendered exactly by a script, but the current tab can be recorded in a
   * browser. Permission is required once, and the recording ends when the layer is closed.
   */
  const filmed = async () => {
    /** @type {any} In Chrome, the current tab is then offered first. */
    const wanted = { video: true, preferCurrentTab: true };
    const stream = await navigator.mediaDevices?.getDisplayMedia?.(wanted).catch(() => undefined);
    if (!stream) return undefined;
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    return video;
  };
  function stopFilm() {
    void film?.then((video) => {
      if (video?.srcObject instanceof MediaStream)
        video.srcObject.getTracks().forEach((track) => track.stop());
    });
    film = undefined;
  }

  /** The slide with the drawing, or only the drawing if the tab can't be recorded */
  const slidePicture = async () => {
    pens.hidden = true;
    try {
      const video = await (film ??= filmed());
      if (!video) return copy(canvas.width, canvas.height, (on) => on.drawImage(canvas, 0, 0));
      // The pens may still be visible in the first frame. If nothing moves, there are no further
      // frames.
      await Promise.race([
        new Promise((done) =>
          video.requestVideoFrameCallback(() => video.requestVideoFrameCallback(done)),
        ),
        new Promise((done) => setTimeout(done, 400)),
      ]);
      return copy(video.videoWidth, video.videoHeight, (on) => on.drawImage(video, 0, 0));
    } finally {
      pens.hidden = false;
    }
  };

  const boardPicture = async () => {
    const [, address] = /url\("(.*?)"\)/.exec(look.backgroundImage) ?? [];
    const picture = address ? await load(address) : undefined;
    const { width, height } = canvas;
    return copy(width, height, (on) => {
      on.fillStyle = look.backgroundColor;
      on.fillRect(0, 0, width, height);
      if (picture) {
        // The same as `background-size: cover`
        const scale = Math.max(width / picture.naturalWidth, height / picture.naturalHeight);
        const [w, h] = [picture.naturalWidth * scale, picture.naturalHeight * scale];
        on.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
      }
      on.drawImage(canvas, 0, 0);
    });
  };

  const save = async () => {
    paint({ laser: false });
    const onSlide = drawing.surface === "slide";
    const name = onSlide ? `slide-${deck.getIndices().h + 1}` : "whiteboard";
    const picture = await (onSlide ? slidePicture() : boardPicture());
    later();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(picture);
    // In Swedish, a time is written as 2026-07-03 15:24:10. The punctuation is removed for the name
    // of the file.
    link.download = `${name}-${new Date().toLocaleString("sv").replaceAll(/[-:]/g, "").replace(" ", "-")}.png`;
    link.click();
    // In some versions of Safari and Firefox, nothing is saved if the address is revoked immediately.
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };

  // Drawing

  /** @param {PointerEvent} event @returns {Point} */
  const at = ({ clientX, clientY, pressure }) => {
    const corner = deck.getSlidesElement().getBoundingClientRect();
    const scale = deck.getScale();
    return [(clientX - corner.left) / scale, (clientY - corner.top) / scale, pressure];
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (drawing.stroke || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drawing = ink.begin(at(event), event.pointerId, event.pointerType === "pen")(drawing);
    later();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drawing.stroke?.pointer) return;
    // All positions since the last frame, so that fast lines are smooth. They're only available in
    // a secure context, and a tablet in the same room may be connected without encryption.
    const all = event.getCoalescedEvents?.() ?? [];
    drawing = ink.extend((all.length > 0 ? all : [event]).map(at))(drawing);
    later();
  });
  for (const type of /** @type {const} */ (["pointerup", "pointercancel"])) {
    canvas.addEventListener(type, (event) => {
      if (event.pointerId !== drawing.stroke?.pointer) return;
      drawing = ink.end(performance.now())(drawing);
      later();
    });
  }

  // Keys. The events are handled here before they're handled in Reveal, where keys with Shift are
  // ignored.

  document.addEventListener(
    "keydown",
    (event) => {
      const typing = "input, textarea, select, [contenteditable]:not([contenteditable=false])";
      if (event.target instanceof Element && event.target.closest(typing)) return;
      const does = ink.forKey(drawing, event, inks.length);
      if (!does) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (does === "save") return void save();
      // All slides are displayed in the overview, but a drawing belongs to a single slide.
      if (!drawing.open && deck.isOverview()) deck.toggleOverview(false);
      change(does);
    },
    true,
  );
  deck.registerKeyboardShortcut("W", "Whiteboard");
  deck.registerKeyboardShortcut("Shift W", "Draw on the slide");

  const here = () => {
    const { h, v } = deck.getIndices();
    change(ink.goTo(`${h}.${v}`));
  };
  here();
  deck.on("slidechanged", here);
  deck.on("overviewshown", () => change(ink.close));
  window.addEventListener("resize", later);
}

/**
 * @type {WeakMap<Stroke, Path2D>} The outlines are stored, because a finished stroke never changes.
 */
const outlines = new WeakMap();

/** @param {Stroke} stroke */
function outline(stroke) {
  const known = outlines.get(stroke);
  if (known) return known;
  const edge = getStroke(stroke.points, {
    size: ink.brushes[stroke.brush].width,
    thinning: 0.55,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !stroke.pen,
  });
  const path = new Path2D();
  edge.forEach(([x, y], i) => {
    const [nextX, nextY] = edge[(i + 1) % edge.length];
    if (i === 0) path.moveTo(x, y);
    path.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  });
  path.closePath();
  outlines.set(stroke, path);
  return path;
}

/** Whether a colour is closer to white than to black. @param {string} colour A colour in CSS */
function isLight(colour) {
  const dot = /** @type {OffscreenCanvasRenderingContext2D} */ (
    new OffscreenCanvas(1, 1).getContext("2d")
  );
  dot.fillStyle = colour;
  dot.fillRect(0, 0, 1, 1);
  const [red, green, blue] = dot.getImageData(0, 0, 1, 1).data;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 127;
}

/**
 * The items of a list in CSS. There can also be commas inside a colour, between brackets.
 * @param {string} list
 */
function inList(list) {
  let depth = 0;
  const parts = [""];
  for (const one of list) {
    depth += one === "(" ? 1 : one === ")" ? -1 : 0;
    if (one === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += one;
  }
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

/** @param {string} address @returns {Promise<HTMLImageElement | undefined>} */
async function load(address) {
  const picture = new Image();
  // A picture from another site can only be saved with the permission of that site.
  picture.crossOrigin = "anonymous";
  picture.src = address;
  return picture.decode().then(
    () => picture,
    () => undefined,
  );
}

/** @param {number} width @param {number} height
 * @param {(on: OffscreenCanvasRenderingContext2D) => void} draw */
function copy(width, height, draw) {
  const sheet = new OffscreenCanvas(width, height);
  draw(/** @type {OffscreenCanvasRenderingContext2D} */ (sheet.getContext("2d")));
  return sheet.convertToBlob({ type: "image/png" });
}
