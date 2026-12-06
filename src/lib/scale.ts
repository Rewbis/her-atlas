// Colour scales for the choropleth.
//
// Palettes are ColorBrewer sequential schemes, both marked colourblind-safe:
//   - YlOrRd where a higher value is worse (darker = worse)
//   - YlGnBu where a higher value is better (darker = better)
// Booleans use a blue/orange pair, which stays distinct under the common
// colour-vision deficiencies. Missing data is never coloured as a value:
// the globe draws it hatched grey (see hatch.ts) and the legend says "No data".

import type { IndicatorLayer } from './data';

const YL_OR_RD = ['#ffffb2', '#fecc5c', '#fd8d3c', '#f03b20', '#bd0026'];
const YL_GN_BU = ['#ffffcc', '#a1dab4', '#41b6c4', '#2c7fb8', '#253494'];
const BOOL = { yes: '#2c7fb8', no: '#fdae61' };

export const NO_DATA = { base: '#525c69', stripe: '#8a94a1' };

export interface LegendItem {
  label: string;
  colour: string;
}

export interface Scale {
  colourFor(value: number): string;
  items: LegendItem[];
  /** Human-readable value, e.g. "26%" or "Yes". */
  format(value: number): string;
}

function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 1.5 ? 1.5 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 3 ? 3 : f <= 4 ? 4 : f <= 5 ? 5 : 10) * pow;
}

const trim = (n: number) => String(Math.round(n * 10) / 10);

export function buildScale(layer: IndicatorLayer): Scale {
  const unit = layer.unit === '%' ? '%' : '';

  if (layer.kind === 'boolean') {
    return {
      colourFor: (v) => (v ? BOOL.yes : BOOL.no),
      items: [
        { label: 'Yes', colour: BOOL.yes },
        { label: 'No', colour: BOOL.no },
      ],
      format: (v) => (v ? 'Yes' : 'No'),
    };
  }

  const palette = layer.higherIsWorse ? YL_OR_RD : YL_GN_BU;
  const n = palette.length;
  const vals = Object.values(layer.values).map((v) => v.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  // Equal-interval classes on rounded bounds: easier to read than quantiles,
  // and a class always means the same range whatever the country.
  const step = niceStep((max - min) / n || 1);
  let lo = Math.floor(min / step) * step;
  if (lo + step * n < max) lo = Math.ceil(max / step) * step - step * n; // keep max inside
  const edges = Array.from({ length: n + 1 }, (_, i) => lo + i * step);

  return {
    colourFor(v) {
      const i = Math.min(n - 1, Math.max(0, Math.floor((v - lo) / step)));
      return palette[i];
    },
    items: palette.map((colour, i) => ({
      label: `${trim(edges[i])}–${trim(edges[i + 1])}${unit}`,
      colour,
    })),
    format: (v) => `${trim(v)}${unit}`,
  };
}
