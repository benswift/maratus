// @ts-check
// The data for drawings on a deck, as immutable values. They're displayed by `board.js`.
//
// There are two surfaces. There is one drawing on the board, which remains until somebody clears
// it. A drawing on a slide belongs to this slide, and is deleted when the layer is closed. The
// laser can be used on both, and the strokes disappear after a short time.

/**
 * @typedef {"board" | "slide"} Surface
 * @typedef {[x: number, y: number, pressure: number]} Point In units of the slide, from the top left corner
 * @typedef {{ ink: number, brush: number, pen: boolean, pointer: number, points: Point[] }} Stroke
 *   `pen` is `true` if the pressure was measured, which isn't possible with a mouse. `pointer` is
 *   the ID of the pointer in the browser.
 * @typedef {{
 *   open: boolean, surface: Surface, ink: number, brush: number,
 *   board: Stroke[], slides: Record<string, Stroke[]>, slide: string,
 *   laser: Stroke[], lifted: number, stroke: Stroke | undefined,
 * }} Drawing `slide` is the current slide, `lifted` the time at which the last stroke of the laser
 *   ended, and `stroke` the current stroke.
 */

/**
 * The widths are in units of the slide, so the thickness of a line is proportional to the size of
 * the slide.
 */
export const brushes = [
  { name: "Fine", width: 6, fades: false },
  { name: "Broad", width: 18, fades: false },
  { name: "Laser", width: 6, fades: true },
];

/** There is a digit for each colour and each brush. */
export const mostInks = 9 - brushes.length;

// The time for which strokes of the laser are displayed after the last one, and the duration of the
// fade, in ms
const stays = 1500;
const fades = 1000;

/** @type {Drawing} */
export const nothing = {
  open: false,
  surface: "board",
  ink: 0,
  brush: 0,
  board: [],
  slides: {},
  slide: "",
  laser: [],
  lifted: 0,
  stroke: undefined,
};

/** @param {Stroke} stroke */
export const isLaser = (stroke) => brushes[stroke.brush].fades;

/** The strokes on the current surface, without the laser. @param {Drawing} drawing */
export const strokes = (drawing) =>
  drawing.surface === "board" ? drawing.board : (drawing.slides[drawing.slide] ?? []);

/** @param {Drawing} drawing @param {Stroke[]} on @returns {Drawing} */
const having = (drawing, on) =>
  drawing.surface === "board"
    ? { ...drawing, board: on }
    : { ...drawing, slides: { ...drawing.slides, [drawing.slide]: on } };

/** Add the current stroke to the others. @param {Drawing} drawing @returns {Drawing} */
function landed(drawing) {
  const { stroke } = drawing;
  if (!stroke) return drawing;
  const rest = { ...drawing, stroke: undefined };
  return isLaser(stroke)
    ? { ...rest, laser: [...drawing.laser, stroke] }
    : having(rest, [...strokes(drawing), stroke]);
}

// Changes. The laser points at something on the screen, so the strokes are removed when that
// changes.

/** @param {Drawing} drawing @returns {Drawing} */
export const close = (drawing) => ({ ...landed(drawing), open: false, slides: {}, laser: [] });

/**
 * There is a key for opening and closing each surface. The drawing on the other one is kept.
 * @param {Surface} surface @returns {(drawing: Drawing) => Drawing}
 */
export const toggle = (surface) => (drawing) => {
  if (!drawing.open) return { ...drawing, open: true, surface };
  if (drawing.surface === surface) return close(drawing);
  return { ...landed(drawing), surface, laser: [] };
};

/** @param {string} slide @returns {(drawing: Drawing) => Drawing} */
export const goTo = (slide) => (drawing) => ({ ...landed(drawing), slide, laser: [] });

/** @param {{ ink: number } | { brush: number }} pen @returns {(drawing: Drawing) => Drawing} */
export const choose = (pen) => (drawing) => ({ ...drawing, ...pen });

/** @param {Drawing} drawing */
export const undo = (drawing) => having(drawing, strokes(drawing).slice(0, -1));

/** @param {Drawing} drawing @returns {Drawing} */
export const clear = (drawing) => ({ ...having(drawing, []), laser: [], stroke: undefined });

/** @param {Point} point @param {number} pointer @param {boolean} pen
 * @returns {(drawing: Drawing) => Drawing} */
export const begin = (point, pointer, pen) => (drawing) => ({
  ...drawing,
  stroke: { ink: drawing.ink, brush: drawing.brush, pen, pointer, points: [point] },
});

/** @param {Point[]} points @returns {(drawing: Drawing) => Drawing} */
export const extend = (points) => (drawing) =>
  drawing.stroke
    ? { ...drawing, stroke: { ...drawing.stroke, points: [...drawing.stroke.points, ...points] } }
    : drawing;

/** @param {number} now @returns {(drawing: Drawing) => Drawing} */
export const end = (now) => (drawing) =>
  drawing.stroke && isLaser(drawing.stroke) ? { ...landed(drawing), lifted: now } : landed(drawing);

/**
 * The remaining opacity of the laser's strokes, from 1 to 0. They all fade together, because a
 * circle and an arrow, for example, usually belong together. @param {Drawing} drawing @param
 * {number} now
 */
export function glow(drawing, now) {
  if (drawing.stroke && isLaser(drawing.stroke)) return 1;
  return Math.min(1, Math.max(0, 1 - (now - drawing.lifted - stays) / fades));
}

/**
 * The change to the drawing for a key, or the string "save". Only the keys for drawing are
 * handled here, so all others still have their function in the deck.
 *
 * @param {Drawing} drawing
 * @param {{ key: string, shiftKey: boolean, ctrlKey: boolean, metaKey: boolean, altKey: boolean }} event
 * @param {number} inks The number of colours
 * @returns {((drawing: Drawing) => Drawing) | "save" | undefined}
 */
export function forKey({ open }, { key, shiftKey, ctrlKey, metaKey, altKey }, inks) {
  if (ctrlKey || metaKey || altKey) return undefined;
  const name = key.toLowerCase();
  if (name === "w") return toggle(shiftKey ? "slide" : "board");
  if (!open) return undefined;
  if (name === "escape") return close;
  if (name === "z" || name === "u") return undo;
  if (name === "c" || name === "backspace" || name === "delete") return clear;
  if (name === "d") return "save";
  if (!/^[1-9]$/.test(key)) return undefined;
  const at = Number(key) - 1;
  if (at < inks) return choose({ ink: at });
  return at - inks < brushes.length ? choose({ brush: at - inks }) : undefined;
}
