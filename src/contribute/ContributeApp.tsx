import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { loadCountryNames } from '../lib/data';
import {
  KIND_LABEL, STATUS_LABEL, contributeUrl, db, errorText, formatDate, must, supabase,
  type Kind, type Profile, type Submission,
} from './api';
import { Field } from './fields';
import AuditLog from './AuditLog';
import Complaints from './Complaints';
import SupportServices from './SupportServices';
import People from './People';
import ReviewItem from './ReviewItem';
import ReviewQueue from './ReviewQueue';
import { NO_FILTERS, type Filters } from './filters';
import SubmissionEditor from './SubmissionEditor';

type View = { name: 'list' } | { name: 'queue' } | { name: 'review'; id: string } | { name: 'people' } | { name: 'support' } | { name: 'complaints' } | { name: 'audit' } | { name: 'edit'; id: string | null; kind: Kind };

const TABS: ['queue' | 'list' | 'people' | 'support' | 'complaints' | 'audit', string, View['name'][]][] = [
  ['queue', 'Review', ['queue', 'review']],
  ['list', 'My submissions', ['list', 'edit']],
  ['people', 'People', ['people']],
  ['support', 'Support services', ['support']],
  ['complaints', 'Complaints', ['complaints']],
  ['audit', 'Audit log', ['audit']],
];

export default function ContributeApp() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  // An expired or used link comes back as #error_description=...
  const [linkError] = useState(() => new URLSearchParams(location.hash.slice(1)).get('error_description'));

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  return (
    <div className="contribute-page">
      <header className="app-header">
        <h1><a href="/">Her Atlas</a></h1>
        <p className="tagline">Contributor area</p>
        {session && (
          <button type="button" className="secondary sign-out" onClick={() => void db.auth.signOut()}>Sign out</button>
        )}
      </header>
      <main>
        {!supabase ? <p role="alert" className="error">The contributor area is not set up on this site yet.</p>
          : session === undefined ? <p>Loading…</p>
          : session ? <Member key={session.user.id} userId={session.user.id} />
          : <SignIn linkError={linkError} />}
      </main>
    </div>
  );
}

function SignIn({ linkError }: { linkError: string | null }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState(linkError ? 'That link has expired or was already used. Ask for a new one below.' : '');

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setState('sending');
    setError('');
    const { error: err } = await db.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: contributeUrl() },
    });
    // Don't reveal whether an address has an account: only report problems
    // that say nothing about it.
    if (err && (err.status === 429 || !err.status || err.status >= 500)) {
      setState('idle');
      setError(err.status === 429 ? 'Too many requests. Wait a few minutes and try again.' : 'The email could not be sent. Try again later.');
      return;
    }
    setState('sent');
  };

  if (state === 'sent') {
    return (
      <section className="card narrow" role="status">
        <h2>Check your email</h2>
        <p>If <strong>{email.trim()}</strong> belongs to a contributor, a sign-in link is on its way. It works once and expires after a short time.</p>
        <button type="button" className="secondary" onClick={() => setState('idle')}>Use a different address</button>
      </section>
    );
  }
  return (
    <form className="card narrow" onSubmit={send}>
      <h2>Sign in</h2>
      <p>Contributions are by invitation. Enter the address you were invited with and we’ll email you a sign-in link. There is no password.</p>
      <p><a href="/privacy.html">How we use your information</a></p>
      {error && <p role="alert" className="error-box">{error}</p>}
      <Field label="Email address" type="email" value={email} onChange={setEmail} required />
      <button type="submit" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Email me a link'}</button>
    </form>
  );
}

function Member({ userId }: { userId: string }) {
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [names, setNames] = useState<Record<string, string>>({});
  const [view, setView] = useState<View>({ name: 'list' });
  const [filters, setFilters] = useState<Filters>(NO_FILTERS); // kept while an item is open
  const [error, setError] = useState('');

  const started = useRef(false); // once only: a repeat would close whatever is open
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const [p, n] = await Promise.all([
          db.from('profiles').select('id, email, role, status, display_name, country_scope').eq('id', userId).maybeSingle(),
          loadCountryNames(),
        ]);
        const me = must(p) as Profile | null;
        setProfile(me);
        if (me?.role === 'approver') setView({ name: 'queue' });
        setNames(n);
      } catch (e) { setError(errorText(e)); }
    })();
  }, [userId]);

  const back = useCallback(() => setView({ name: 'list' }), []);

  // Shown on the tab, because nothing else tells approvers that one arrived.
  const approver = profile?.role === 'approver' && profile.status === 'active';
  const [openComplaints, setOpenComplaints] = useState(0);
  const countComplaints = useCallback(() => {
    void db.from('complaints').select('id', { count: 'exact', head: true }).is('closed_at', null)
      .then(({ count }) => setOpenComplaints(count ?? 0));
  }, []);
  useEffect(() => { if (approver) countComplaints(); }, [approver, countComplaints]);

  if (error) return <p role="alert" className="error-box">{error}</p>;
  if (profile === undefined) return <p>Loading…</p>;
  if (!profile || profile.status !== 'active') {
    return (
      <section className="card narrow">
        <h2>No access</h2>
        <p>{profile ? 'Your contributor access is paused.' : 'This account has not been invited to contribute.'} Contact the person who invited you.</p>
        {profile && <SuspendedNote />}
      </section>
    );
  }

  return (
    <>
      {profile.role === 'approver' && (
        <nav className="tabs" aria-label="Contributor area">
          {TABS.map(([name, label, views]) => (
            <button key={name} type="button" aria-current={views.includes(view.name) ? 'page' : undefined}
              onClick={() => setView({ name } as View)}>{label}{name === 'complaints' && openComplaints > 0 && ` (${openComplaints})`}</button>
          ))}
        </nav>
      )}
      {view.name === 'queue' ? <ReviewQueue filters={filters} setFilters={setFilters} names={names} open={(id) => setView({ name: 'review', id })} />
        : view.name === 'review' ? <ReviewItem key={view.id} id={view.id} profile={profile} names={names} onBack={() => setView({ name: 'queue' })} />
        : view.name === 'support' ? <SupportServices names={names} />
        : view.name === 'complaints' ? <Complaints onChange={countComplaints} />
        : view.name === 'audit' ? <AuditLog />
        : view.name === 'people' ? <People names={names} />
        : view.name === 'edit' ? <SubmissionEditor key={view.id ?? 'new'} id={view.id} kind={view.kind} profile={profile} names={names} onBack={back} />
        : <SubmissionList profile={profile} names={names} open={(id, kind) => setView({ name: 'edit', id, kind })} />}
    </>
  );
}

const SuspendedNote = () => (
  <p>If a testimony needs to be withdrawn, tell them that too: it will be taken down.</p>
);

function SubmissionList({ profile, names, open }: { profile: Profile; names: Record<string, string>; open: (id: string | null, kind: Kind) => void }) {
  const [rows, setRows] = useState<Submission[] | null>(null);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
    void (async () => {
      try {
        setRows(must(await db.from('submissions')
          .select('id, kind, status, author_id, iso3, target_ref, publish_after, updated_at')
          .eq('author_id', profile.id).order('updated_at', { ascending: false })) as Submission[]);
      } catch (e) { setError(errorText(e)); }
    })();
  }, [profile.id]);

  return (
    <>
      <section className="card">
        <h2>Add something new</h2>
        <div className="actions">
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button key={k} type="button" onClick={() => open(null, k)}>{KIND_LABEL[k]}</button>
          ))}
        </div>
        <p className="hint">Nothing is public until an approver has reviewed it.</p>
      </section>
      <section className="card">
        <h2 ref={heading} tabIndex={-1}>Your submissions</h2>
        {error && <p role="alert" className="error-box">{error}</p>}
        {!rows && !error && <p>Loading…</p>}
        {rows?.length === 0 && <p className="muted">You haven’t added anything yet.</p>}
        {!!rows?.length && (
          <ul className="rows">
            {rows.map((s) => (
              <li key={s.id}>
                <button type="button" className="link" onClick={() => open(s.id, s.kind)}>{KIND_LABEL[s.kind]}: {names[s.iso3] ?? s.iso3}</button>
                <span className={`status status-${s.status}`}>{STATUS_LABEL[s.status]}</span>
                <span className="muted small">Updated {formatDate(s.updated_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
