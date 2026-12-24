import { useEffect, useRef, useState } from 'react';
import { KIND_LABEL, STATUS_LABEL, db, errorText, formatDate, must, sendNotifications, type Kind, type Status, type Submission } from './api';
import { Field } from './fields';
import type { Filters } from './filters';

const LIMIT = 500;
const DAY = 86_400_000;
const daysSince = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / DAY);

interface Props {
  filters: Filters;
  setFilters: (f: Filters) => void;
  names: Record<string, string>;
  open: (id: string) => void;
}

export default function ReviewQueue({ filters, setFilters, names, open }: Props) {
  const [rows, setRows] = useState<Submission[] | null>(null);
  const [emailOff, setEmailOff] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const { status } = filters;

  useEffect(() => {
    heading.current?.focus();
    void sendNotifications().then((on) => setEmailOff(on === false));
  }, []);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        // Other people's drafts are theirs until they send them.
        let q = db.from('submissions').select('id, kind, status, author_id, iso3, target_ref, publish_after, updated_at, submitted_at')
          .neq('status', 'draft').order('submitted_at').limit(LIMIT);
        if (status) q = q.eq('status', status);
        const data = must(await q) as Submission[];
        if (current) { setRows(data); setError(''); }
      } catch (e) { if (current) setError(errorText(e)); }
    })();
    return () => { current = false; };
  }, [status]);

  const set = (key: keyof Filters) => (v: string) => setFilters({ ...filters, [key]: v });
  const shown = rows?.filter((s) =>
    (!filters.kind || s.kind === filters.kind) && (!filters.iso3 || s.iso3 === filters.iso3)
    && (!filters.age || daysSince(s.submitted_at ?? s.updated_at) >= Number(filters.age)));
  const countries = [...new Set([...(rows ?? []).map((s) => s.iso3), filters.iso3])].filter(Boolean)
    .map((c) => ({ value: c, label: names[c] ?? c })).sort((a, b) => a.label.localeCompare(b.label));

  return (
    <section className="card">
      <h2 ref={heading} tabIndex={-1}>Review</h2>
      {emailOff && <p className="hint">Email notifications are off until an email service is set up, so contributors need to be told by hand.</p>}
      <div className="field-row">
        <Field label="Status" any="Any status" value={filters.status} onChange={set('status')}
          options={(Object.keys(STATUS_LABEL) as Status[]).filter((s) => s !== 'draft').map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
        <Field label="Type" any="Any type" value={filters.kind} onChange={set('kind')}
          options={(Object.keys(KIND_LABEL) as Kind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
        <Field label="Country" any="Any country" value={filters.iso3} onChange={set('iso3')} options={countries} />
        <Field label="Age" any="Any age" value={filters.age} onChange={set('age')}
          options={[3, 7, 14, 30].map((n) => ({ value: String(n), label: `${n} days or older` }))} />
      </div>
      {error && <p role="alert" className="error-box">{error}</p>}
      <p role="status" className="muted small">{shown ? `${shown.length} shown, oldest first.` : error ? '' : 'Loading…'}</p>
      {rows?.length === LIMIT && <p className="hint">Only the oldest {LIMIT} are loaded. Choose a status to narrow them down.</p>}
      <ul className="rows">
        {shown?.map((s) => {
          const since = s.submitted_at ?? s.updated_at;
          return (
            <li key={s.id}>
              <button type="button" className="link" onClick={() => open(s.id)}>{KIND_LABEL[s.kind]}: {names[s.iso3] ?? s.iso3}</button>
              {s.target_ref && <span className="muted small">Changes an existing entry</span>}
              <span className={`status status-${s.status}`}>{STATUS_LABEL[s.status]}</span>
              <span className="muted small">Sent {formatDate(since)}{s.status === 'submitted' && ` (${daysSince(since)} days ago)`}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
