import { useId, useState, type KeyboardEvent } from 'react';
import { searchCountries, type CountryOption } from '../lib/search';

interface Props { countries: CountryOption[]; onSelect: (iso3: string) => void }

/** Type to find a country; arrow keys, Enter and Escape work (ARIA combobox pattern). */
export default function CountrySearch({ countries, onSelect }: Props) {
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const found = searchCountries(countries, text);
  const showing = open && text.trim() !== '';

  const choose = (c: CountryOption) => { setText(''); setOpen(false); onSelect(c.iso3); };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) {
      e.preventDefault();
      setOpen(true);
      if (showing) setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
    } else if (e.key === 'Enter' && showing && found[active]) {
      e.preventDefault();
      choose(found[active]);
    } else if (e.key === 'Escape' && showing) {
      e.nativeEvent.stopImmediatePropagation(); // close the suggestions, not the panel
      setOpen(false);
    }
  };

  return (
    <div className="search">
      <label className="visually-hidden" htmlFor={id}>Find a country</label>
      <input
        id={id} type="text" role="combobox" autoComplete="off" placeholder="Find a country" value={text}
        aria-expanded={showing} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={showing && found[active] ? `${id}-${found[active].iso3}` : undefined}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={onKeyDown} onBlur={() => setOpen(false)}
      />
      {showing && found.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label="Countries">
          {found.map((c, i) => (
            // Mouse down, not click: a click would blur the box and close the list first.
            <li key={c.iso3} id={`${id}-${c.iso3}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); choose(c); }}>{c.name}</li>
          ))}
        </ul>
      )}
      {showing && !found.length && <ul><li className="none">No country found</li></ul>}
      <p className="visually-hidden" role="status">{showing ? `${found.length || 'No'} ${found.length === 1 ? 'country' : 'countries'} found` : ''}</p>
    </div>
  );
}
