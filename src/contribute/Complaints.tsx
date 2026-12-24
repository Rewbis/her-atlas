import { useCallback, useEffect, useState } from 'react';
import { db, errorText, formatDate, must } from './api';
import { Field } from './fields';

interface Complaint {
  id: string; reference: string; kind: 'complaint' | 'request'; message: string; name: string | null; contact: string | null;
  received_at: string; acknowledged_at: string | null; outcome: string | null; closed_at: string | null;
}

/** The law gives 30 days "beginning when the complaint is received", so the day it arrives is day one. */
const acknowledgeBy = (iso: string) => new Date(Date.parse(iso) + 29 * 86_400_000).toISOString();

/** Messages from the public form. Replies are sent by hand, outside the app. */
export default function Complaints({ onChange }: { onChange: () => void }) {
  const [rows, setRows] = useState<Complaint[] | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    setRows(must(await db.from('complaints')
      .select('id, reference, kind, message, name, contact, received_at, acknowledged_at, outcome, closed_at')
      .order('closed_at', { ascending: false, nullsFirst: true }).order('received_at')) as Complaint[]);
  }, []);
  useEffect(() => {
    void (async () => { try { await load(); } catch (e) { setError(errorText(e)); } })();
  }, [load]);

  const run = async (action: () => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>, message: string) => {
    setBusy(true); setError(''); setDone('');
    try { must(await action()); await load(); onChange(); setDone(message); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const save = (c: Complaint, change: Partial<Complaint>, message: string) =>
    run(() => db.from('complaints').update(change).eq('id', c.id).select('id').single(), message);

  return (
    <section className="card">
      <h2>Complaints and requests</h2>
      <p className="hint">
        From the form on the public site. Reply from your own email or phone, using only the contact given: someone else may
        see her messages. Confirm that you received a complaint within 30 days. Requests about someone’s information normally
        need an answer within a month.
      </p>
      {error && <p role="alert" className="error-box">{error}</p>}
      <p role="status" className="done">{done}</p>
      {!rows && !error && <p>Loading…</p>}
      {rows?.length === 0 && <p className="muted">None yet.</p>}
      {rows?.map((c) => (
        <article key={c.id} className="comment">
          <h3>
            {c.kind === 'complaint' ? 'Complaint' : 'Request'} {c.reference}{' '}
            <span className="status">{c.closed_at ? `Closed ${formatDate(c.closed_at)}` : c.acknowledged_at ? 'Waiting for an outcome' : `Confirm receipt by ${formatDate(acknowledgeBy(c.received_at))}`}</span>
          </h3>
          <p className="muted small">Received {formatDate(c.received_at)}{c.acknowledged_at && `, confirmed ${formatDate(c.acknowledged_at)}`}</p>
          <p>{c.message}</p>
          <dl className="facts">
            <dt>Name</dt><dd>{c.name ?? 'Not given'}</dd>
            <dt>How to reply</dt><dd>{c.contact ?? 'Not given, so no reply is possible'}</dd>
            {c.closed_at && <><dt>Outcome</dt><dd>{c.outcome}</dd></>}
          </dl>
          {!c.closed_at && (
            <Field label="Outcome" hint="What you did and told them. Only approvers see this." rows={2} maxLength={5000} required
              value={outcomes[c.id] ?? ''} onChange={(v) => setOutcomes((o) => ({ ...o, [c.id]: v }))} />
          )}
          <div className="actions">
            {!c.acknowledged_at && !c.closed_at && (
              <button type="button" disabled={busy} aria-label={`I’ve confirmed receipt of ${c.reference}`}
                onClick={() => void save(c, { acknowledged_at: new Date().toISOString() }, 'Marked as confirmed.')}>I’ve confirmed receipt</button>
            )}
            {!c.closed_at && (
              <button type="button" className="secondary" disabled={busy || !outcomes[c.id]?.trim()} aria-label={`Close ${c.reference}`}
                onClick={() => void save(c, { outcome: outcomes[c.id].trim(), closed_at: new Date().toISOString() }, 'Closed.')}>Close</button>
            )}
            <button type="button" className="danger" disabled={busy} aria-label={`Delete ${c.reference}`} onClick={() => {
              if (window.confirm(`Delete ${c.reference} for good? This can’t be undone, and no record of it is kept.`)) {
                void run(() => db.from('complaints').delete().eq('id', c.id).select('id').single(), 'Deleted.');
              }
            }}>Delete</button>
          </div>
        </article>
      ))}
    </section>
  );
}
