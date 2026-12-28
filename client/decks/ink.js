// @ts-check
// What's drawn over a deck, as plain values. `board.js` shows them.
//
// There are two surfaces. The board has one drawing, which stays until somebody clears it. A
// drawing on a slide belongs to that slide, and goes when the pen is put away. The laser works
// on both, and what it draws fades by itself.

/**
 * @typedef {"board" | "slide"} Surface
 * @typedef {[x: number, y: number, pressure: number]} Point In the units of a slide, from its corner
 * @typedef {{ ink: number, brush: number, pen: boolean, pointer: number, points: Point[] }} Stroke
 *   `pen` says that the pressure is real, because a mouse has none. `pointer` is the browser's
 *   number for what draws it.
 * @typedef {{
 *   open: boolean, surface: Surface, ink: number, brush: number,
 *   board: Stroke[], slides: Record<string, Stroke[]>, slide: string,
 *   laser: Stroke[], lifted: number, stroke: Stroke | undefined,
 * }} Drawing `slide` is the present one, `lifted` when the laser last stopped, and `stroke` the one
 *   that's being drawn.
 */

/** Their widths are in the units of a slide, so a line is as thick on every screen. */
export const brushes = [
  { name: "Fine", width: 6, fades: false },
  { name: "Broad", width: 18, fades: false },
  { name: "Laser", width: 6, fades: true },
];

/** Each ink and each brush has a digit. */
export const mostInks = 9 - brushes.length;

// How long the laser's strokes stay after the last one, and how long they take to go, in ms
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

/** What's on the present surface, without the laser. @param {Drawing} drawing */
export const strokes = (drawing) =>
  drawing.surface === "board" ? drawing.board : (drawing.slides[drawing.slide] ?? []);

/** @param {Drawing} drawing @param {Stroke[]} on @returns {Drawing} */
const having = (drawing, on) =>
  drawing.surface === "board"
    ? { ...drawing, board: on }
    : { ...drawing, slides: { ...drawing.slides, [drawing.slide]: on } };

/** The stroke that's being drawn, put with the others. @param {Drawing} drawing @returns {Drawing} */
function landed(drawing) {
  const { stroke } = drawing;
  if (!stroke) return drawing;
  const rest = { ...drawing, stroke: undefined };
  return isLaser(stroke)
    ? { ...rest, laser: [...drawing.laser, stroke] }
    : having(rest, [...strokes(drawing), stroke]);
}

// Changes. The laser points at what's on the screen, so its strokes go with it.

/** @param {Drawing} drawing @returns {Drawing} */
export const close = (drawing) => ({ ...landed(drawing), open: false, slides: {}, laser: [] });

/** Each surface has a key, which opens it and closes it again. The other one keeps its drawing.
 * @param {Surface} surface @returns {(drawing: Drawing) => Drawing} */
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

/** How much is left of what the laser drew, from 1 to 0. They all go together, because a circle
 * and an arrow mostly make one point. @param {Drawing} drawing @param {number} now */
export function glow(drawing, now) {
  if (drawing.stroke && isLaser(drawing.stroke)) return 1;
  return Math.min(1, Math.max(0, 1 - (now - drawing.lifted - stays) / fades));
}

/**
 * What a key does to the drawing, or the word "save". The pen only takes the keys that it
 * needs, so the deck still goes on with the others.
 *
 * @param {Drawing} drawing
 * @param {{ key: string, shiftKey: boolean, ctrlKey: boolean, metaKey: boolean, altKey: boolean }} event
 * @param {number} inks How many there are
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
