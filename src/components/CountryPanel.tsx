import type { IndicatorLayer, NotableWoman, Testimony } from '../lib/data';
import type { SupportService } from '../lib/publications';
import type { Scale } from '../lib/scale';
import TestimonyCard from './TestimonyCard';
import SupportCard from './SupportCard';
import WomanCard from './WomanCard';

export interface LoadedLayer {
  layer: IndicatorLayer;
  scale: Scale;
}

interface Props {
  iso3: string;
  name: string;
  layers: LoadedLayer[];
  women: NotableWoman[]; // already filtered by the year range
  womenTotal: number; // before filtering
  testimonies: Testimony[];
  support: SupportService[];
  countryName: (iso3: string) => string;
  onSelectCountry: (iso3: string) => void;
}

export default function CountryPanel({
  iso3, name, layers, women, womenTotal, testimonies, support, countryName, onSelectCountry,
}: Props) {
  const hiddenByFilter = womenTotal - women.length;

  return (
    <>
      <h2 id="panel-title">{name}</h2>

      <section aria-labelledby="sec-indicators">
        <h3 id="sec-indicators">At a glance</h3>
        {layers.some((l) => l.layer.contentNote) && (
          <p className="content-note">Content note: includes figures on violence against women. <a href="#sec-support">Support services</a></p>
        )}
        <dl className="indicators">
          {layers.map(({ layer, scale }) => {
            const v = layer.values[iso3];
            return (
              <div key={layer.id} className="indicator">
                <dt>{layer.title}</dt>
                <dd>
                  {v ? (
                    <>
                      <span className="indicator-value">{scale.format(v.value)}</span>
                      {v.low != null && v.high != null && (
                        <span className="muted"> (95% interval {scale.format(v.low)}–{scale.format(v.high)})</span>
                      )}
                      <span className="muted"> · {v.year} · </span>
                      {v.corrected ? (
                        <a href={v.sourceUrl} target="_blank" rel="noreferrer" className="muted">Corrected by a contributor: source</a>
                      ) : (
                        <a href={layer.source.url} target="_blank" rel="noreferrer" className="muted">{layer.source.publisher}</a>
                      )}
                    </>
                  ) : (
                    <span className="muted">No data</span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      <section aria-labelledby="sec-women">
        <h3 id="sec-women">Notable women</h3>
        {womenTotal === 0 ? (
          <p className="muted">No women born here are listed yet.</p>
        ) : (
          <>
            <p className="muted small">
              {women.length} shown
              {hiddenByFilter > 0 && <> ({hiddenByFilter} hidden by the birth-year filter)</>}. Selected
              automatically from Wikidata by birthplace, balancing occupations and including women without
              English Wikipedia articles.
              {women.some((w) => w.curated) && ' Entries marked “Added by a contributor” were reviewed before publication.'}
            </p>
            <div className="women-list">
              {women.map((w) => (
                <WomanCard
                  key={w.id}
                  woman={w}
                  contextIso3={iso3}
                  countryName={countryName}
                  onSelectCountry={onSelectCountry}
                />
              ))}
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="sec-testimonies">
        <h3 id="sec-testimonies">Testimonies</h3>
        {testimonies.length === 0 ? (
          <p className="muted">No testimonies for this country yet.</p>
        ) : (
          testimonies.map((t) => <TestimonyCard key={t.id} testimony={t} />)
        )}
      </section>

      <section aria-labelledby="sec-support">
        <h3 id="sec-support" tabIndex={-1}>Support services</h3>
        {support.length === 0 ? (
          <p className="muted">None listed for this country yet.</p>
        ) : (
          <ul className="support-list">
            {support.map((s) => <SupportCard key={s.id} service={s} />)}
          </ul>
        )}
      </section>
    </>
  );
}
