import { useEffect, useState } from 'react';
import { db, errorText, must } from './api';
import { Field } from './fields';

interface Row {
  id: number;
  at: string;
  actor_id: string | null;
  action: 'insert' | 'update' | 'delete';
  table_name: string;
  row_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
}

const TABLES: Record<string, string> = {
  submissions: 'Submission', testimony_details: 'Testimony details', notable_woman_details: 'Notable woman details',
  indicator_correction_details: 'Figure details', consent_records: 'Consent', media_assets: 'File', reviews: 'Decision',
  review_comments: 'Message', publications: 'Published version', profiles: 'Person', invites: 'Invite',
  support_services: 'Support service', approver_emails: 'Approver list',
};
const ACTIONS = { insert: 'added', update: 'changed', delete: 'deleted' };
const PAGE = 50;
const NOISE = new Set(['updated_at']);

const text = (v: unknown) => (v == null ? '(empty)' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** The fields that differ, or every filled-in field for an added or deleted row. */
function changes(r: Row): [string, string | null, string | null][] {
  const keys = Object.keys({ ...r.old_values, ...r.new_values }).filter((k) => !NOISE.has(k));
  return keys.flatMap((k): [string, string | null, string | null][] => {
    const a = r.old_values?.[k];
    const b = r.new_values?.[k];
    if (r.action === 'update' ? JSON.stringify(a) === JSON.stringify(b) : (a ?? b) == null) return [];
    return [[k.replaceAll('_', ' '), r.old_values && text(a), r.new_values && text(b)]];
  });
}

/** The append-only audit log: all of it, or one submission's history (rowId). */
export default function AuditLog({ rowId }: { rowId?: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [table, setTable] = useState('');
  const [pages, setPages] = useState(1);
  const [state, setState] = useState<'loading' | 'more' | 'end'>('loading');
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        let q = db.from('audit_log').select('*').order('id', { ascending: false }).limit(pages * PAGE + 1);
        if (rowId) q = q.eq('row_id', rowId);
        if (table) q = q.eq('table_name', table);
        const [log, profiles] = await Promise.all([q, db.from('profiles').select('id, email, display_name')]);
        const data = must(log) as Row[];
        const names = must(profiles) as { id: string; email: string; display_name: string | null }[];
        if (!current) return;
        setPeople(new Map(names.map((p) => [p.id, p.display_name ?? p.email])));
        setRows(data.slice(0, pages * PAGE));
        setState(data.length > pages * PAGE ? 'more' : 'end');
      } catch (e) { if (current) setError(errorText(e)); }
    })();
    return () => { current = false; };
  }, [rowId, table, pages]);

  return (
    <section className="card">
      <h2>{rowId ? 'History' : 'Audit log'}</h2>
      <p className="hint">Who changed what, newest first. Entries can’t be edited or deleted.</p>
      {!rowId && (
        <Field label="Show" any="Everything" value={table} onChange={(v) => { setTable(v); setPages(1); }}
          options={Object.entries(TABLES).map(([value, label]) => ({ value, label }))} />
      )}
      {error && <p role="alert" className="error-box">{error}</p>}
      {!error && !rows.length && <p className="muted">{state === 'loading' ? 'Loading…' : 'Nothing yet.'}</p>}
      <ul className="audit">
        {rows.map((r) => (
          <li key={r.id}>
            <details>
              <summary>
                {new Date(r.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}: {TABLES[r.table_name] ?? r.table_name} {ACTIONS[r.action]} by{' '}
                {r.actor_id ? people.get(r.actor_id) ?? 'a deleted account' : 'the server'}
                {r.table_name === 'submissions' && r.old_values?.status !== r.new_values?.status && r.new_values && ` (now ${text(r.new_values.status).replaceAll('_', ' ')})`}
              </summary>
              <dl className="facts">
                {changes(r).map(([k, a, b]) => (
                  <div key={k}><dt>{k}</dt><dd>{a !== null && <del>{a}</del>} {b !== null && <ins>{b}</ins>}</dd></div>
                ))}
              </dl>
            </details>
          </li>
        ))}
      </ul>
      {state === 'more' && <button type="button" className="secondary" onClick={() => setPages(pages + 1)}>Show more</button>}
    </section>
  );
}
