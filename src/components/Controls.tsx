import { useId } from 'react';
import type { IndicatorMeta } from '../lib/data';
import { formatYear } from '../lib/data';
import type { YearScale } from '../lib/yearScale';

interface Props {
  layers: IndicatorMeta[];
  layerId: string | null;
  onLayerChange: (id: string | null) => void;
  rotate: boolean;
  onRotateChange: (on: boolean) => void;
  showWomen: boolean;
  onShowWomenChange: (on: boolean) => void;
  yearScale: YearScale | null;
  yearRange: [number, number]; // slider positions
  onYearRangeChange: (r: [number, number]) => void;
  womenShown: number;
  womenTotal: number;
}

export default function Controls({
  layers, layerId, onLayerChange, rotate, onRotateChange, showWomen, onShowWomenChange,
  yearScale, yearRange, onYearRangeChange, womenShown, womenTotal,
}: Props) {
  const id = useId();
  const [from, to] = yearRange;
  const fullRange = yearScale ? from === 0 && to === yearScale.max : true;

  return (
    <section className="controls" aria-label="Map controls">
      <fieldset>
        <legend>Colour countries by</legend>
        {layers.map((l) => (
          <label key={l.id} className="radio">
            <input
              type="radio"
              name={`${id}-layer`}
              value={l.id}
              checked={layerId === l.id}
              onChange={() => onLayerChange(l.id)}
            />
            {l.title}
          </label>
        ))}
        <label className="radio">
          <input
            type="radio"
            name={`${id}-layer`}
            value=""
            checked={layerId === null}
            onChange={() => onLayerChange(null)}
          />
          None
        </label>
      </fieldset>

      <fieldset>
        <legend>Notable women</legend>
        <label className="checkbox">
          <input type="checkbox" checked={showWomen} onChange={(e) => onShowWomenChange(e.target.checked)} />
          Show on globe
        </label>

        {yearScale && (
          <div className="year-range">
            <p className="year-range-value" id={`${id}-yr`} aria-live="polite">
              Born {formatYear(yearScale.toYear(from))} to {formatYear(yearScale.toYear(to))}
              {' · '}
              {womenShown.toLocaleString()} of {womenTotal.toLocaleString()}
            </p>
            <label>
              <span>From</span>
              <input
                type="range"
                min={0}
                max={yearScale.max}
                value={from}
                aria-valuetext={formatYear(yearScale.toYear(from))}
                aria-describedby={`${id}-yr`}
                onChange={(e) => onYearRangeChange([Math.min(Number(e.target.value), to), to])}
              />
            </label>
            <label>
              <span>To</span>
              <input
                type="range"
                min={0}
                max={yearScale.max}
                value={to}
                aria-valuetext={formatYear(yearScale.toYear(to))}
                aria-describedby={`${id}-yr`}
                onChange={(e) => onYearRangeChange([from, Math.max(Number(e.target.value), from)])}
              />
            </label>
            {!fullRange && (
              <p className="hint">
                Women with no recorded birth year are hidden while a range is set.{' '}
                <button type="button" className="link" onClick={() => onYearRangeChange([0, yearScale.max])}>
                  Reset
                </button>
              </p>
            )}
          </div>
        )}
      </fieldset>

      <label className="checkbox">
        <input type="checkbox" checked={rotate} onChange={(e) => onRotateChange(e.target.checked)} />
        Turn the globe slowly
      </label>
    </section>
  );
}
