import type { IndicatorLayer } from '../lib/data';
import type { Scale } from '../lib/scale';

interface Props {
  layer: IndicatorLayer;
  scale: Scale;
}

export default function Legend({ layer, scale }: Props) {
  const { minYear, maxYear } = layer.coverage;
  const years = minYear === maxYear ? String(maxYear) : `${minYear}–${maxYear}`;

  return (
    <section className="legend" aria-label={`Legend: ${layer.title}`}>
      <h2>{layer.title}</h2>
      {layer.contentNote && (
        <p className="content-note">Content note: this layer is about violence against women.</p>
      )}
      <ul>
        {scale.items.map((it) => (
          <li key={it.label}>
            <span className="swatch" style={{ background: it.colour }} aria-hidden="true" />
            {it.label}
          </li>
        ))}
        <li>
          <span className="swatch swatch-nodata" aria-hidden="true" />
          No data
        </li>
      </ul>
      <p className="legend-source">
        Source:{' '}
        <a href={layer.source.url} target="_blank" rel="noreferrer">
          {layer.source.publisher}
        </a>
        , {years}. {layer.coverage.countries} countries
        {layer.coverage.noPolygon.length > 0 && <> ({layer.coverage.noPolygon.length} too small to show on this globe)</>}.
      </p>
    </section>
  );
}
