import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { callServer, contributeUrl, db, errorText, formatDate, must, type Profile } from './api';
import { CountryScope, Field } from './fields';

interface Invite {
  id: string;
  email: string;
  country_scope: string[] | null;
  created_at: string;
  linked_at: string | null;
  revoked_at: string | null;
}

/** Approvers only: invite contributors, change their countries, pause or remove them. */
export default function People({ names }: { names: Record<string, string> }) {
  const [people, setPeople] = useState<Profile[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState('');
  const [scope, setScope] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    const [p, i] = await Promise.all([
      db.from('profiles').select('id, email, role, status, display_name, country_scope').order('created_at'),
      db.from('invites').select('id, email, country_scope, created_at, linked_at, revoked_at')
        .is('linked_at', null).is('revoked_at', null).order('created_at', { ascending: false }),
    ]);
    setPeople(must(p) as Profile[]);
    setInvites(must(i) as Invite[]);
  }, []);

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true); setError(''); setDone('');
    try { await action(); setDone(message); } catch (e) { setError(errorText(e)); }
    try { await load(); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };

  useEffect(() => {
    void (async () => {
      try { await load(); } catch (e) { setError(errorText(e)); }
    })();
  }, [load]);

  const invite = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await callServer('invite', { email, country_scope: scope, redirect_to: contributeUrl() });
      setEmail(''); setScope([]);
    }, `Invite sent to ${email.trim()}.`);
  };

  const update = (p: Profile, change: Partial<Pick<Profile, 'status' | 'country_scope'>>, message: string) =>
    run(async () => must(await db.from('profiles').update(change).eq('id', p.id).select('id').single()), message);

  return (
    <>
      <form className="card" onSubmit={invite}>
        <h2>Invite a contributor</h2>
        <Field label="Their email address" type="email" value={email} onChange={setEmail} required />
        <CountryScope value={scope} onChange={setScope} names={names} />
        <button type="submit" disabled={busy}>Send invite</button>
        {error && <p role="alert" className="error-box">{error}</p>}
        <p role="status" className="done">{done}</p>
      </form>

      {invites.length > 0 && (
        <section className="card">
          <h2>Open invites</h2>
          <ul className="rows">
            {invites.map((i) => (
              <li key={i.id}>
                <span>{i.email}</span>
                <span className="muted small">{formatDate(i.created_at)}</span>
                <button type="button" className="secondary" disabled={busy}
                  onClick={() => run(async () => must(await db.from('invites').update({ revoked_at: new Date().toISOString() }).eq('id', i.id).select('id').single()), 'Invite cancelled.')}>
                  Cancel invite
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <h2>People</h2>
        {!people && !error && <p>Loading…</p>}
        <ul className="people">
          {people?.map((p) => <Person key={p.id + (p.country_scope ?? []).join()} p={p} names={names} busy={busy} update={update} />)}
        </ul>
      </section>
    </>
  );
}

function Person({ p, names, busy, update }: {
  p: Profile; names: Record<string, string>; busy: boolean;
  update: (p: Profile, change: Partial<Pick<Profile, 'status' | 'country_scope'>>, message: string) => void;
}) {
  const [scope, setScope] = useState(p.country_scope ?? []);
  const changed = scope.join() !== (p.country_scope ?? []).join();
  const who = p.display_name ? `${p.display_name} (${p.email})` : p.email;
  return (
    <li>
      <p><strong>{who}</strong> <span className="muted">{p.role === 'approver' ? 'Approver' : p.status === 'active' ? 'Contributor' : p.status === 'suspended' ? 'Paused' : 'Removed'}</span></p>
      {p.role === 'approver' ? <p className="hint">Approvers are set in the project’s configuration.</p> : (
        <>
          <CountryScope value={scope} onChange={setScope} names={names} />
          <div className="actions">
            {changed && <button type="button" disabled={busy} onClick={() => update(p, { country_scope: scope.length ? scope : null }, `Countries updated for ${p.email}.`)}>Save countries</button>}
            {p.status === 'active'
              ? <button type="button" className="secondary" disabled={busy} onClick={() => update(p, { status: 'suspended' }, `${p.email} is paused.`)}>Pause access</button>
              : <button type="button" className="secondary" disabled={busy} onClick={() => update(p, { status: 'active' }, `${p.email} has access again.`)}>Restore access</button>}
            {p.status !== 'removed' && <button type="button" className="danger" disabled={busy} onClick={() => update(p, { status: 'removed' }, `${p.email} is removed.`)}>Remove</button>}
          </div>
        </>
      )}
    </li>
  );
}
