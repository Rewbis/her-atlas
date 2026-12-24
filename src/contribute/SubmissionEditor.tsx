import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CONTENT_WARNINGS } from '../lib/contentWarnings';
import { loadIndicatorIndex, type IndicatorMeta } from '../lib/data';
import {
  KIND_LABEL, STATUS_LABEL, callServer, db, errorText, formatDate, must, sendNotifications,
  type Kind, type Profile, type Submission,
} from './api';
import { toNotes, type CommentRow, type Note, type ReviewRow } from './notes';
import { Check, Field } from './fields';
import FilesSection, { type Media } from './FilesSection';
import { blankForm, consentRow, detailsRow, formFrom, targetRef, type Form } from './formModel';

const DETAILS_TABLE: Record<Kind, string> = {
  testimony: 'testimony_details',
  notable_woman: 'notable_woman_details',
  indicator_correction: 'indicator_correction_details',
};


interface Props {
  id: string | null;
  kind: Kind;
  profile: Profile;
  names: Record<string, string>;
  onBack: () => void;
  /** An approver correcting someone's submission from the review page. */
  reviewing?: boolean;
}

export default function SubmissionEditor({ id: startId, kind, profile, names, onBack, reviewing }: Props) {
  const [id, setId] = useState(startId);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [form, setForm] = useState<Form>(blankForm);
  const [hasConsent, setHasConsent] = useState(false);
  const [formPath, setFormPath] = useState<string | null>(null);
  const [media, setMedia] = useState<Media[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [indicators, setIndicators] = useState<IndicatorMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const set = <K extends keyof Form>(key: K) => (value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
    setDone('');
  };

  const load = useCallback(async (sid: string, resetForm: boolean) => {
    const [s, d, c, m, r, com] = await Promise.all([
      db.from('submissions').select('id, kind, status, author_id, iso3, target_ref, publish_after, updated_at').eq('id', sid).single(),
      db.from(DETAILS_TABLE[kind]).select('*').eq('submission_id', sid).maybeSingle(),
      db.from('consent_records').select('*').eq('submission_id', sid).maybeSingle(),
      db.from('media_assets').select('id, kind, provider, provider_ref, review_path, bytes, created_at, alt_text').eq('submission_id', sid).order('created_at'),
      db.from('reviews').select('id, decision, reason, created_at').eq('submission_id', sid),
      db.from('review_comments').select('id, author_id, body, created_at').eq('submission_id', sid),
    ]);
    const sub = must(s) as Submission;
    const consent = must(c) as Record<string, string | null> | null;
    setSubmission(sub);
    setHasConsent(!!consent);
    setFormPath(consent?.form_path ?? null);
    setMedia(must(m) as Media[]);
    if (resetForm) setForm(formFrom(sub, must(d) as Record<string, unknown> | null, consent));
    setNotes(toNotes(must(r) as ReviewRow[], must(com) as CommentRow[], (author) => (author === profile.id ? 'You' : 'Reviewer')));
  }, [kind, profile.id]);

  // React runs effects twice in development; a second load would wipe early typing.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        if (kind === 'indicator_correction') setIndicators(await loadIndicatorIndex());
        if (startId) await load(startId, true);
      } catch (e) { setError(errorText(e)); }
      setLoading(false);
      heading.current?.focus();
    })();
  }, [kind, startId, load]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const status = submission?.status ?? 'draft';
  const editable = reviewing
    ? ['submitted', 'changes_requested', 'approved', 'published'].includes(status)
    : status === 'draft' || status === 'changes_requested';

  const save = async (): Promise<string> => {
    // Check everything before writing anything.
    const details = detailsRow(kind, form);
    const consent = kind === 'testimony' ? consentRow(form, hasConsent) : null;
    if (!form.iso3) throw new Error('Choose a country.');
    const base = {
      iso3: form.iso3,
      target_ref: targetRef(kind, form),
      publish_after: form.publishAfter ? `${form.publishAfter}T00:00:00Z` : null,
    };
    let sid = id;
    if (sid) {
      must(await db.from('submissions').update(base).eq('id', sid).select('id').single());
    } else {
      sid = (must(await db.from('submissions').insert({ kind, ...base }).select('id').single()) as { id: string }).id;
      setId(sid);
    }
    must(await db.from(DETAILS_TABLE[kind]).upsert({ submission_id: sid, ...details }).select('submission_id').single());
    if (consent) {
      must(hasConsent
        ? await db.from('consent_records').update(consent).eq('submission_id', sid).select('submission_id').single()
        : await db.from('consent_records').insert({ submission_id: sid, ...consent }).select('submission_id').single());
      setHasConsent(true);
    }
    setDirty(false);
    await load(sid, false);
    return sid;
  };

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true); setError(''); setDone('');
    try { await action(); setDone(message); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };

  const onSave = (e: FormEvent) => { e.preventDefault(); void run(save, reviewing ? 'Corrections saved.' : 'Draft saved.'); };
  const onSubmit = () => run(async () => {
    const sid = await save();
    if (!form.audioOnly && media.some((m) => m.kind === 'image' && !m.alt_text)) throw new Error('Describe each picture under Files before you send this.');
    must(await db.rpc('submit_submission', { p_id: sid }));
    void sendNotifications();
    await load(sid, false);
  }, 'Sent for review.');
  const leave = () => { if (!dirty || window.confirm('Leave without saving your changes?')) onBack(); };

  const countries = (profile.role === 'approver' || !profile.country_scope ? Object.keys(names) : profile.country_scope)
    .map((c) => ({ value: c, label: names[c] ?? c })).sort((a, b) => a.label.localeCompare(b.label));

  if (loading) return <p>Loading…</p>;

  return (
    <>
      <p><button type="button" className="link" onClick={leave}>{reviewing ? '← Back to the review' : '← Your submissions'}</button></p>
      {/* noValidate: a draft may be incomplete; save() explains what it needs. */}
      <form className="card" onSubmit={onSave} noValidate>
        <h2 ref={heading} tabIndex={-1}>{KIND_LABEL[kind]} <span className={`status status-${status}`}>{STATUS_LABEL[status]}</span></h2>
        {reviewing && <p>You are correcting someone else’s submission. Every change is recorded in the audit log.{status === 'published' && ' The public page stays as it is until you publish the changes.'}</p>}
        {!reviewing && status === 'changes_requested' && <p>The reviewer asked for changes. See the messages below, edit, then send it again.</p>}
        {!editable && <p>This can’t be edited now. The details are shown for reference.</p>}

        <fieldset disabled={!editable || busy}>
          <Field label="Country" value={form.iso3} onChange={set('iso3')} options={countries} required />
          {kind === 'testimony' && <TestimonyFields form={form} set={set} />}
          {kind === 'notable_woman' && <WomanFields form={form} set={set} />}
          {kind === 'indicator_correction' && <IndicatorFields form={form} set={set} indicators={indicators} />}
        </fieldset>

        {error && <p role="alert" className="error-box">{error}</p>}
        <p role="status" className="done">{done}</p>
        {editable && (
          <div className="actions">
            <button type="submit" className="secondary" disabled={busy}>{reviewing ? 'Save corrections' : 'Save draft'}</button>
            {!reviewing && <button type="button" disabled={busy} onClick={onSubmit}>Save and send for review</button>}
            {id && !reviewing && status === 'draft' && (
              <button type="button" className="danger" disabled={busy} onClick={() => {
                if (window.confirm('Delete this draft and its files? This cannot be undone.')) {
                  void run(async () => { await callServer('uploads', { action: 'delete_draft', submission_id: id }); onBack(); }, '');
                }
              }}>Delete draft</button>
            )}
          </div>
        )}
      </form>

      {kind === 'testimony' && (
        <FilesSection submissionId={id} userId={profile.id} media={media} formPath={formPath} hasConsent={hasConsent}
          editable={editable} reload={() => load(id!, false)} />
      )}
      {id && !reviewing && status !== 'draft' && <Messages id={id} notes={notes} canPost={status !== 'withdrawn'} reload={() => load(id, false)} />}
      {id && !reviewing && !['draft', 'rejected', 'withdrawn'].includes(status) && <Withdraw id={id} published={status === 'published'} reload={() => load(id, false)} />}
    </>
  );
}

type Setter = <K extends keyof Form>(key: K) => (value: Form[K]) => void;

function TestimonyFields({ form, set }: { form: Form; set: Setter }) {
  return (
    <>
      <p className="content-note">
        Keep her safe: leave out anything that could show where she lives or identify someone who hasn’t agreed to be
        included, in the text and in any file.
      </p>
      <Field label="Title" value={form.title} onChange={set('title')} required maxLength={200} />
      <Field label="Language code" hint="The language she speaks, for example en, pt-BR or yue." value={form.language} onChange={set('language')} required maxLength={35} />
      <Field label="Transcript" hint="Everything said, in the original language. Needed before you send it for review." value={form.transcript}
        onChange={set('transcript')} required rows={10} maxLength={100000} lang={form.language || undefined} />
      <Field label="English translation" value={form.translation} onChange={set('translation')} rows={6} maxLength={100000} />
      {form.translation && <Field label="Translated by" value={form.translatedBy} onChange={set('translatedBy')} required maxLength={200} />}

      <h3>How she is named</h3>
      <Field label="Name shown" value={form.anonymity} onChange={(v) => set('anonymity')((v || 'anonymous') as Form['anonymity'])} required options={[
        { value: 'anonymous', label: 'Anonymous' }, { value: 'pseudonym', label: 'A made-up name' },
        { value: 'first_name', label: 'First name only' }, { value: 'named', label: 'Full name' },
      ]} />
      {form.anonymity !== 'anonymous' && (
        <Field label="Exactly what to show" hint="This will be public." value={form.publicName} onChange={set('publicName')} required maxLength={120} />
      )}
      <Check label="The recording is audio only, at her request" checked={form.audioOnly} onChange={set('audioOnly')} />
      <Check label="Her voice must be altered" checked={form.voiceAltered} onChange={set('voiceAltered')} />
      <Check label="Her face must be blurred" checked={form.faceBlur} onChange={set('faceBlur')} />
      {(form.voiceAltered || form.faceBlur) && <p className="hint">The site can’t do this for you. Make the change before you upload or link a recording.</p>}
      <Field label="Don’t publish before" type="date" value={form.publishAfter} onChange={set('publishAfter')} />

      <fieldset>
        <legend>Content warnings</legend>
        <div className="check-grid">
          {Object.entries(CONTENT_WARNINGS).map(([tag, label]) => (
            <Check key={tag} label={label} checked={form.warnings.includes(tag)}
              onChange={(on) => set('warnings')(on ? [...form.warnings, tag] : form.warnings.filter((w) => w !== tag))} />
          ))}
        </div>
      </fieldset>

      <h3>Who recorded and checked it</h3>
      <p className="hint">Private: seen only by you and the approvers.</p>
      <div className="field-row">
        <Field label="Name" value={form.curatorName} onChange={set('curatorName')} maxLength={200} />
        <Field label="Organisation" value={form.curatorOrg} onChange={set('curatorOrg')} maxLength={200} />
      </div>

      <h3>Her consent</h3>
      <p className="hint">Private. A testimony can’t be approved without this and a signed form.</p>
      <Field label="Where she agreed it can be shown" value={form.scopeWhere} onChange={set('scopeWhere')} maxLength={1000} />
      <div className="field-row">
        <Field label="Date she agreed" type="date" value={form.consentDate} onChange={set('consentDate')} />
        <Field label="Show until" type="date" hint="Leave empty for until she withdraws." value={form.scopeUntil} onChange={set('scopeUntil')} />
      </div>
      <Field label="Who asked for her consent" value={form.collectedBy} onChange={set('collectedBy')} maxLength={200} />
      <Field label="How she can withdraw" hint="What she was told, for example who to contact." value={form.withdrawal} onChange={set('withdrawal')} rows={2} maxLength={2000} />
    </>
  );
}

function WomanFields({ form, set }: { form: Form; set: Setter }) {
  return (
    <>
      <Field label="Name" value={form.name} onChange={set('name')} required maxLength={200} />
      <div className="field-row">
        <Field label="Born" type="number" hint="Year. Use a minus sign for BCE." value={form.born} onChange={set('born')} />
        <Field label="Died" type="number" hint="Year, if known." value={form.died} onChange={set('died')} />
      </div>
      <Field label="Occupations" hint="Separate with commas, up to 10." value={form.occupations} onChange={set('occupations')} />
      <Field label="Description" value={form.description} onChange={set('description')} rows={4} maxLength={1000} />
      <Field label="Birthplace" value={form.place} onChange={set('place')} maxLength={200} />
      <div className="field-row">
        <Field label="Latitude" type="number" step="any" hint="Places her point on the globe." value={form.lat} onChange={set('lat')} />
        <Field label="Longitude" type="number" step="any" hint="Fill in both or neither." value={form.lng} onChange={set('lng')} />
      </div>
      <Field label="Wikidata ID" hint="For example Q7259. Add it if she is already on the globe and this is a correction." value={form.qid} onChange={set('qid')} />
      <Field label="Sources" hint="Web addresses, one per line. At least one is needed before review." value={form.sources} onChange={set('sources')} rows={3} required />
    </>
  );
}

function IndicatorFields({ form, set, indicators }: { form: Form; set: Setter; indicators: IndicatorMeta[] }) {
  const chosen = indicators.find((i) => i.id === form.indicatorId);
  return (
    <>
      <Field label="Which figure" value={form.indicatorId} onChange={(v) => { set('indicatorId')(v); set('value')(''); }} required
        options={indicators.map((i) => ({ value: i.id, label: i.title }))} />
      <div className="field-row">
        {chosen?.kind === 'boolean'
          ? <Field label="Correct value" value={form.value} onChange={set('value')} required options={[{ value: '1', label: 'Yes' }, { value: '0', label: 'No' }]} />
          : <Field label={`Correct value${chosen ? ` (${chosen.unit})` : ''}`} type="number" step="any" value={form.value} onChange={set('value')} required />}
        <Field label="Year" type="number" value={form.year} onChange={set('year')} required />
      </div>
      <Field label="Source" type="url" hint="A web address where this figure can be checked." value={form.sourceUrl} onChange={set('sourceUrl')} required />
      <Field label="Note" value={form.note} onChange={set('note')} rows={3} maxLength={2000} />
    </>
  );
}

export function Messages({ id, notes, canPost, reload, title = 'Messages with the reviewer' }: { title?: string; id: string; notes: Note[]; canPost: boolean; reload: () => Promise<void> }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      must(await db.from('review_comments').insert({ submission_id: id, body: body.trim() }).select('id').single());
      setBody('');
      await reload();
    } catch (err) { setError(errorText(err)); }
    setBusy(false);
  };
  return (
    <form className="card" onSubmit={send}>
      <h2>{title}</h2>
      {notes.length === 0 && <p className="muted">No messages yet.</p>}
      {notes.map((n) => (
        <div className="comment" key={n.id}>
          <p className="muted small">{n.who}, {formatDate(n.at)}</p>
          <p>{n.body}</p>
        </div>
      ))}
      {canPost && (
        <>
          <Field label="Your message" value={body} onChange={setBody} rows={3} maxLength={5000} required />
          {error && <p role="alert" className="error-box">{error}</p>}
          <button type="submit" className="secondary" disabled={busy || !body.trim()}>Send message</button>
        </>
      )}
    </form>
  );
}

export function Withdraw({ id, published, reload }: { id: string; published: boolean; reload: () => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!window.confirm('Withdraw this? It cannot be sent again afterwards.')) return;
    setBusy(true); setError('');
    try {
      must(await db.rpc('withdraw_submission', { p_id: id, p_reason: reason }));
      void sendNotifications();
      // The page is already gone. This deletes the public files; an hourly job retries if it fails.
      await callServer('media', { action: 'cleanup' }).catch(() => {});
      await reload();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  };
  return (
    <form className="card" onSubmit={go}>
      <h2>Withdraw</h2>
      <p>{published ? 'It will be taken off the site straight away, and the public copies of any recordings or pictures deleted.' : 'It will be taken out of review.'} This is final.</p>
      <Field label="Reason" hint="Private: seen only by you and the approvers." value={reason} onChange={setReason} rows={2} maxLength={2000} required />
      {error && <p role="alert" className="error-box">{error}</p>}
      <button type="submit" className="danger" disabled={busy || !reason.trim()}>Withdraw</button>
    </form>
  );
}
