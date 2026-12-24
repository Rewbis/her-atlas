import { useId, type ReactNode } from 'react';

interface FieldProps {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  type?: 'text' | 'email' | 'url' | 'date' | 'number';
  rows?: number;
  options?: { value: string; label: string }[];
  maxLength?: number;
  step?: string;
  lang?: string;
  /** For a filter: the wording of the empty option. */
  any?: string;
}

/** One labelled input, textarea (rows) or select (options), with an optional hint. */
export function Field({ label, hint, value, onChange, required, type = 'text', rows, options, maxLength, step, lang, any }: FieldProps) {
  const id = useId();
  const shared = {
    id, value, required, maxLength, lang,
    'aria-describedby': hint ? `${id}-hint` : undefined,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}{!required && any === undefined && <span className="optional"> (optional)</span>}</label>
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      {options ? (
        <select {...shared}>
          <option value="">{any ?? 'Choose…'}</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : rows ? <textarea {...shared} rows={rows} /> : <input {...shared} type={type} step={step} />}
    </div>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="checkbox">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/** Pick any number of countries; none means every country. */
export function CountryScope({ value, onChange, names }: { value: string[]; onChange: (v: string[]) => void; names: Record<string, string> }) {
  const id = useId();
  const left = Object.entries(names).filter(([c]) => !value.includes(c)).sort((a, b) => a[1].localeCompare(b[1]));
  return (
    <div className="field">
      <label htmlFor={id}>Countries they can write about</label>
      <p className="hint" id={`${id}-hint`}>{value.length ? 'Only the countries listed.' : 'None chosen: they can write about any country.'}</p>
      {value.length > 0 && (
        <ul className="chips">
          {value.map((c) => (
            <li key={c}>
              {names[c] ?? c}
              <button type="button" aria-label={`Remove ${names[c] ?? c}`} onClick={() => onChange(value.filter((x) => x !== c))}>×</button>
            </li>
          ))}
        </ul>
      )}
      <select id={id} value="" aria-describedby={`${id}-hint`} onChange={(e) => e.target.value && onChange([...value, e.target.value].sort())}>
        <option value="">Add a country…</option>
        {left.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
      </select>
    </div>
  );
}
