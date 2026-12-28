/** The outline of a line that's drawn by hand, as wide as the pressure at each point says. */
export function getStroke(
  points: [x: number, y: number, pressure: number][],
  options: {
    size: number;
    thinning: number;
    smoothing: number;
    streamline: number;
    simulatePressure: boolean;
  },
): [x: number, y: number][];
