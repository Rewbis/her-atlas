import { useMemo, useState } from 'react';
import type { NotableWoman, Testimony } from '../lib/data';
import type { CountryOption } from '../lib/search';
import type { LoadedLayer } from './CountryPanel';

interface Props {
  countries: CountryOption[];
  layers: LoadedLayer[];
  women: Map<string, NotableWoman[]>;
  testimonies: Testimony[];
  onSelect: (iso3: string) => void;
  note: string | null;
}

/** Everything on the globe as a table that needs no 3D graphics. */
export default function CountryTable({ countries, layers, women, testimonies, onSelect, note }: Props) {
  const [sort, setSort] = useState<{ key: string; down: boolean }>({ key: 'name', down: false });

  const columns = useMemo(() => {
    const told = new Map<string, number>();
    for (const t of testimonies) if (!t.placeholder) told.set(t.iso3, (told.get(t.iso3) ?? 0) + 1);
    return [
      ...layers.map(({ layer, scale }) => ({
        key: layer.id, title: layer.title,
        value: (iso3: string) => layer.values[iso3]?.value ?? null,
        text: (iso3: string) => { const v = layer.values[iso3]; return v ? `${scale.format(v.value)} (${v.year})` : 'No data'; },
      })),
      { key: 'women', title: 'Notable women', value: (c: string) => women.get(c)?.length ?? 0, text: (c: string) => String(women.get(c)?.length ?? 0) },
      { key: 'testimonies', title: 'Testimonies', value: (c: string) => told.get(c) ?? 0, text: (c: string) => String(told.get(c) ?? 0) },
    ];
  }, [layers, women, testimonies]);

  const rows = useMemo(() => {
    const column = columns.find((c) => c.key === sort.key);
    if (!column) return sort.down ? [...countries].reverse() : countries;
    return [...countries].sort((a, b) => {
      const [x, y] = [column.value(a.iso3), column.value(b.iso3)];
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // no data always last
      return sort.down ? y - x : x - y;
    });
  }, [countries, columns, sort]);

  const header = (key: string, title: string) => (
    <th key={key} scope="col" aria-sort={sort.key !== key ? undefined : sort.down ? 'descending' : 'ascending'}>
      <button type="button" onClick={() => setSort({ key, down: sort.key === key ? !sort.down : key !== 'name' })}>
        {title}<span aria-hidden="true">{sort.key === key ? (sort.down ? ' ↓' : ' ↑') : ''}</span>
      </button>
    </th>
  );

  return (
    <div className="list-view" role="region" aria-label="Country list" tabIndex={0}>
      {note && <p role="status">{note}</p>}
      <p className="list-note">
        {countries.length} countries and territories. Choose a country for its details, or a heading to sort.{' '}
        {layers.some((l) => l.layer.contentNote) && 'Content note: includes figures on violence against women.'}
      </p>
      <table>
        <caption className="visually-hidden">Figures by country</caption>
        <thead><tr>{header('name', 'Country')}{columns.map((c) => header(c.key, c.title))}</tr></thead>
        <tbody>
          {rows.map(({ iso3, name }) => (
            <tr key={iso3}>
              <th scope="row"><button type="button" className="link" onClick={() => onSelect(iso3)}>{name}</button></th>
              {columns.map((c) => <td key={c.key} className={c.value(iso3) === null ? 'muted' : undefined}>{c.text(iso3)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
