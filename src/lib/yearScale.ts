// Piecewise birth-year scale for the slider. Birth years are very skewed
// (half the women were born after ~1970, a few in antiquity), so a linear
// slider would squash the 20th century into a sliver. Each segment between
// these breakpoints gets an equal share of the slider's travel.

const INNER = [0, 1000, 1500, 1800, 1900, 1950, 2000];
export const STEPS_PER_SEGMENT = 100;

export interface YearScale {
  max: number; // slider positions run 0..max
  toYear(pos: number): number;
  toPos(year: number): number;
}

export function makeYearScale(minYear: number, maxYear: number): YearScale {
  const lo = Math.min(Math.floor(minYear / 500) * 500, INNER[0] - 500);
  const hi = Math.max(Math.ceil(maxYear / 10) * 10, INNER.at(-1)! + 10);
  const bp = [lo, ...INNER, hi];
  const segs = bp.length - 1;
  const max = segs * STEPS_PER_SEGMENT;

  const round = (y: number) => {
    const unit = y < 1500 ? 50 : y < 1900 ? 10 : 1;
    return Math.round(y / unit) * unit;
  };

  return {
    max,
    toYear(pos) {
      if (pos <= 0) return lo;
      if (pos >= max) return hi;
      const s = Math.floor(pos / STEPS_PER_SEGMENT);
      const t = (pos - s * STEPS_PER_SEGMENT) / STEPS_PER_SEGMENT;
      return round(bp[s] + t * (bp[s + 1] - bp[s]));
    },
    toPos(year) {
      if (year <= lo) return 0;
      if (year >= hi) return max;
      let s = 0;
      while (year > bp[s + 1]) s++;
      return Math.round((s + (year - bp[s]) / (bp[s + 1] - bp[s])) * STEPS_PER_SEGMENT);
    },
  };
}
