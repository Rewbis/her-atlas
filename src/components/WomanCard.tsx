import type { NotableWoman } from '../lib/data';
import { formatLifespan } from '../lib/data';

interface Props {
  woman: NotableWoman;
  /** Country the card is shown under (omitted in the single-woman view). */
  contextIso3?: string;
  countryName: (iso3: string) => string;
  onSelectCountry?: (iso3: string) => void;
  highlighted?: boolean;
  headingLevel?: 'h3' | 'h2';
}

const langName = (() => {
  let dn: Intl.DisplayNames | undefined;
  try { dn = new Intl.DisplayNames(['en'], { type: 'language' }); } catch { /* old browser */ }
  return (code: string) => {
    if (code === 'simple') return 'Simple English';
    try { return dn?.of(code) ?? code; } catch { return code; }
  };
})();

const hostName = (url: string) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'link'; }
};

export default function WomanCard({ woman: w, contextIso3, countryName, onSelectCountry, highlighted, headingLevel = 'h3' }: Props) {
  const H = headingLevel;
  const life = formatLifespan(w.born, w.died);
  const others = w.countries.filter((c) => c !== contextIso3);

  return (
    <article className={`woman-card${highlighted ? ' is-highlighted' : ''}`} id={`woman-${w.id}`}>
      <H className="woman-name" lang={w.nameLang ?? undefined}>
        {w.name}
        {life && <span className="woman-life"> {life}</span>}
      </H>
      {w.curated && <p className="curated-flag">Added by a contributor</p>}
      {w.occupations.length > 0 && <p className="woman-occ">{w.occupations.join(' · ')}</p>}
      {w.description && <p className="woman-desc">{w.description}</p>}
      <p className="woman-meta">
        {w.place ? <>Born in {w.place}{w.approxLocation && ' (approximate location)'}</> : 'Birthplace recorded only as the country'}
        {others.length > 0 && (
          <>
            {' · '}
            {contextIso3 ? 'Also listed under ' : 'Listed under '}
            {others.map((c, i) => (
              <span key={c}>
                {i > 0 && ', '}
                {onSelectCountry ? (
                  <button type="button" className="link" onClick={() => onSelectCountry(c)}>{countryName(c)}</button>
                ) : (
                  countryName(c)
                )}
              </span>
            ))}
          </>
        )}
      </p>
      <p className="woman-links">
        {w.wikipedia.length > 0 && (
          <>
            Wikipedia:{' '}
            {w.wikipedia.map((a, i) => (
              <span key={a.url}>
                {i > 0 && ' · '}
                <a href={a.url} target="_blank" rel="noreferrer" hrefLang={a.lang}>{langName(a.lang)}</a>
              </span>
            ))}
            {' · '}
          </>
        )}
        {/^Q\d+$/.test(w.id) && <a href={`https://www.wikidata.org/wiki/${w.id}`} target="_blank" rel="noreferrer">Wikidata</a>}
      </p>
      {!!w.sourceUrls?.length && (
        <p className="woman-links">
          Sources:{' '}
          {w.sourceUrls.map((url, i) => (
            <span key={url}>{i > 0 && ' · '}<a href={url} target="_blank" rel="noreferrer">{hostName(url)}</a></span>
          ))}
        </p>
      )}
    </article>
  );
}
