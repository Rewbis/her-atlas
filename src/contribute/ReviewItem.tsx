import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import TestimonyCard from '../components/TestimonyCard';
import WomanCard from '../components/WomanCard';
import { loadCountries } from '../lib/countries';
import { loadIndicator, loadWomen, type IndicatorLayer, type NotableWoman } from '../lib/data';
import { toTestimony, toWoman, type IndicatorContent, type TestimonyContent, type WomanContent } from '../lib/publications';
import { buildScale } from '../lib/scale';
import AuditLog from './AuditLog';
import { KIND_LABEL, STATUS_LABEL, callServer, db, errorText, formatDate, must, sendNotifications, type Profile, type Submission } from './api';
import { compare, womanContent, type Content, type Difference } from './compare';
import { Check, Field } from './fields';
import type { Media } from './FilesSection';
import { toNotes, type CommentRow, type Note, type ReviewRow } from './notes';
import SubmissionEditor, { Messages, Withdraw } from './SubmissionEditor';

// Keys must match app.testimony_checklist_items() in the database, which refuses approval without them.
const CHECKLIST: [string, string][] = [
  ['consent_attached', 'The signed consent form is attached, and I have read it.'],
  ['anonymity_honoured', 'She is named only as she asked, and any voice or face change she needs has been made.'],
  ['metadata_stripped', 'Hidden details have been removed from every file. I have checked any linked video by eye.'],
  ['transcript_matches_media', 'The transcript matches the recording, if there is one, and picture descriptions are accurate.'],
  ['no_unconsented_third_parties', 'Nobody else can be identified without having agreed.'],
  ['no_location_risk', 'Nothing could show where she, or someone who abused her, is.'],
];

const SIGNED_URL_SECONDS = 300;

interface Consent {
  scope_where: string; scope_until: string | null; consent_date: string; collected_by: string;
  withdrawal_instructions: string; form_path: string | null;
}
interface TestimonyPrivate {
  anonymity: string; public_name: string | null;
  curator_name: string | null; curator_org: string | null; voice_altered: boolean; face_blur_required: boolean; audio_only: boolean;
}
interface Loaded {
  submission: Submission;
  author: string;
  content: Content | null;
  live: Content | null; // what is public from this submission
  consent: Consent | null;
  details: TestimonyPrivate | null;
  media: (Media & { url?: string })[];
  formUrl: string | null;
  notes: Note[];
  ended: string | null; // the last day, once consent has run out
  embargoed: boolean; // publish_after is still ahead
}

interface Props { id: string; profile: Profile; names: Record<string, string>; onBack: () => void }

export default function ReviewItem({ id, profile, names, onBack }: Props) {
  const [data, setData] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(0); // reloads the history after each change
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const [s, p, live, c, d, m, r, com, people] = await Promise.all([
      db.from('submissions').select('id, kind, status, author_id, iso3, target_ref, publish_after, updated_at, submitted_at').eq('id', id).single(),
      db.rpc('preview_submission', { p_id: id }),
      db.from('publications').select('content').eq('submission_id', id).is('superseded_at', null).is('unpublished_at', null).maybeSingle(),
      db.from('consent_records').select('*').eq('submission_id', id).maybeSingle(),
      db.from('testimony_details').select('anonymity, public_name, curator_name, curator_org, voice_altered, face_blur_required, audio_only').eq('submission_id', id).maybeSingle(),
      db.from('media_assets').select('id, kind, provider, provider_ref, review_path, bytes, alt_text').eq('submission_id', id).order('created_at'),
      db.from('reviews').select('id, decision, reason, created_at').eq('submission_id', id),
      db.from('review_comments').select('id, author_id, body, created_at').eq('submission_id', id),
      db.from('profiles').select('id, email, display_name'),
    ]);
    const submission = must(s) as Submission;
    const who = new Map((must(people) as Pick<Profile, 'id' | 'email' | 'display_name'>[]).map((x) => [x.id, x.display_name ?? x.email]));
    const consent = must(c) as Consent | null;
    // Links to private files work for a few minutes, for approvers only.
    const sign = async (bucket: string, path: string) =>
      must(await db.storage.from(bucket).createSignedUrl(path, SIGNED_URL_SECONDS))!.signedUrl;
    const media = await Promise.all((must(m) as Media[]).map(async (x) => (x.review_path ? { ...x, url: await sign('review-media', x.review_path) } : x)));
    setData({
      submission, consent, media,
      ended: consent?.scope_until && Date.parse(consent.scope_until) + 86_400_000 <= Date.now() ? consent.scope_until : null,
      embargoed: !!submission.publish_after && Date.parse(submission.publish_after) > Date.now(),
      author: who.get(submission.author_id) ?? 'Unknown',
      content: p.error ? null : (p.data as Content),
      live: (must(live) as { content: Content } | null)?.content ?? null,
      details: must(d) as TestimonyPrivate | null,
      formUrl: consent?.form_path ? await sign('consent-forms', consent.form_path) : null,
      notes: toNotes(must(r) as ReviewRow[], must(com) as CommentRow[], (a) => (a === profile.id ? 'You' : who.get(a) ?? 'Unknown')),
    });
    setVersion((v) => v + 1);
  }, [id, profile.id]);

  useEffect(() => {
    if (editing) return;
    void (async () => {
      try { await load(); heading.current?.focus(); } catch (e) { setError(errorText(e)); }
    })();
  }, [load, editing]);

  /** Run a workflow action, reload, then send any emails it queued. */
  const act = async (action: () => PromiseLike<unknown>, message: string) => {
    setError(''); setDone('');
    try {
      await action();
      void sendNotifications();
      await load();
      setDone(message);
    } catch (e) { setError(errorText(e)); }
  };

  if (!data) return error ? <p role="alert" className="error-box">{error}</p> : <p>Loading…</p>;
  const { submission: s, content } = data;
  if (editing) return <SubmissionEditor id={id} kind={s.kind} profile={profile} names={names} reviewing onBack={() => setEditing(false)} />;

  const canEdit = ['submitted', 'approved', 'published'].includes(s.status);
  const unpublishedChanges = s.status === 'published' && !!content && !sameContent(content, data.live);

  return (
    <>
      <p><button type="button" className="link" onClick={onBack}>← Review queue</button></p>
      <section className="card">
        <h2 ref={heading} tabIndex={-1}>{KIND_LABEL[s.kind]}: {names[s.iso3] ?? s.iso3} <span className={`status status-${s.status}`}>{STATUS_LABEL[s.status]}</span></h2>
        <p className="muted">
          From {data.author}{s.submitted_at && `, sent ${formatDate(s.submitted_at)}`}.
          {s.publish_after && ` Not to be public before ${formatDate(s.publish_after)}.`}
        </p>
        {s.author_id === profile.id && <p className="content-note">This is your own submission. If you can, ask another approver to review it.</p>}
        {canEdit && <button type="button" className="secondary" onClick={() => setEditing(true)}>Correct the details</button>}
      </section>

      <section className="card">
        <h2>Preview</h2>
        <p className="hint">{['rejected', 'withdrawn'].includes(s.status) ? 'This is not public, and can’t be published.' : 'Exactly what the public will see.'}</p>
        {content ? <Preview submission={s} content={content} live={data.live} names={names} files={data.media} /> : <p className="muted">There is nothing to preview.</p>}
      </section>

      {s.kind === 'testimony' && <PrivateDetails data={data} reload={load} />}

      {error && <p role="alert" className="error-box">{error}</p>}
      <p role="status" className="done">{done}</p>
      {s.status === 'submitted' && <Decision testimony={s.kind === 'testimony'} asked={[data.details?.audio_only && 'audio only', data.details?.voice_altered && 'her voice altered', data.details?.face_blur_required && 'her face blurred'].filter(Boolean).join(', ')}
        decide={(decision, reason, checklist) =>
        act(async () => must(await db.rpc('review_submission', { p_id: id, p_decision: decision, p_reason: reason, p_checklist: checklist })),
          decision === 'approved' ? 'Approved. Publish it when you are ready.' : decision === 'rejected' ? 'Rejected.' : 'Sent back for changes.')} />}
      {data.ended && s.status === 'published' && <p className="content-note">Her consent ended on {formatDate(data.ended)}, so this is no longer public. If she has agreed to a longer time, correct “Show until”.</p>}
      {data.ended && s.status === 'approved' && <p className="error-box">Her consent ended on {formatDate(data.ended)}, so this can’t be published.</p>}
      {!data.ended && (s.status === 'approved' || unpublishedChanges) && (
        <Publish label={unpublishedChanges ? 'Publish the changes' : 'Publish'}
          note={unpublishedChanges ? 'Someone has corrected this since it was published. The public still sees the earlier version.'
            : data.embargoed && s.publish_after ? `It will appear on the globe on ${formatDate(s.publish_after)}.` : 'It will appear on the globe straight away.'}
          publish={() => act(async () => (s.kind === 'testimony'
            ? callServer('media', { action: 'publish', submission_id: id }) // copies the files too
            : must(await db.rpc('publish_submission', { p_id: id }))), 'Published.')} />
      )}

      <Messages id={id} notes={data.notes} canPost={s.status !== 'withdrawn'} reload={load} title="Messages with the contributor" />
      {s.status === 'withdrawn' && data.media.some((m) => !m.review_path) && <p className="content-note">A linked video is no longer shown here, but it is still on YouTube or Vimeo. Ask whoever uploaded it to delete it there.</p>}
      {!['rejected', 'withdrawn'].includes(s.status) && <Withdraw id={id} published={s.status === 'published'} reload={load} />}
      <AuditLog key={version} rowId={id} />
    </>
  );
}

/** Uploads that aren't public yet play from their private, short-lived links. */
const withPrivateLinks = (c: TestimonyContent, files: Loaded['media']): TestimonyContent => ({
  ...c, media: c.media.map((m) => ({ ...m, url: m.url ?? files.find((f) => f.id === m.id)?.url ?? null })),
});

/** Compare as the database would store them, whatever order the keys come in. */
function sameContent(a: Content, b: Content | null): boolean {
  const sorted = (o: Content) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  return !!b && sorted(a) === sorted(b);
}

function Preview({ submission: s, content, live, names, files }: { files: Loaded['media']; submission: Submission; content: Content; live: Content | null; names: Record<string, string> }) {
  const [woman, setWoman] = useState<{ shown: NotableWoman | null; existing?: NotableWoman } | null>(null);
  const [layer, setLayer] = useState<IndicatorLayer | null>(null);
  const [current, setCurrent] = useState<Content | null>(null);
  const [error, setError] = useState('');
  const name = (iso3: string) => names[iso3] ?? iso3;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        // Another published contribution about the same record counts as current.
        const other = s.target_ref && !live
          ? must(await db.from('publications').select('content').eq('kind', s.kind).eq('content->>target_ref', s.target_ref)
            .neq('submission_id', s.id).is('superseded_at', null).is('unpublished_at', null)
            .order('published_at', { ascending: false }).limit(1).maybeSingle()) as { content: Content } | null
          : null;
        let before = live ?? other?.content ?? null;
        if (s.kind === 'notable_woman') {
          const c = content as unknown as WomanContent;
          const [women, countries] = await Promise.all([loadWomen(), loadCountries()]);
          const existing = c.wikidata_qid ? women.find((w) => w.id === c.wikidata_qid) : undefined;
          const p = countries.find((f) => f.properties.iso3 === s.iso3)?.properties;
          before ??= existing ? womanContent(existing) : null;
          if (active) setWoman({ existing, shown: toWoman(s, c, existing, () => (p ? { lat: p.labelLat, lng: p.labelLng } : null)) });
        } else if (s.kind === 'indicator_correction') {
          const l = await loadIndicator((content as unknown as IndicatorContent).indicator_id);
          const v = l.values[s.iso3];
          before ??= v ? { value: v.value, year: v.year, source_url: v.sourceUrl } : null;
          if (active) setLayer(l);
        }
        if (active) setCurrent(before);
      } catch (e) { if (active) setError(errorText(e)); }
    })();
    return () => { active = false; };
  }, [s, content, live]);

  const figure = content as unknown as IndicatorContent;
  const old = layer?.values[s.iso3];
  return (
    <>
      <div className="preview">
        {s.kind === 'testimony' && <><h3 className="visually-hidden">Testimony</h3><TestimonyCard testimony={toTestimony(s, withPrivateLinks(content as unknown as TestimonyContent, files))} /></>}
        {s.kind === 'notable_woman' && woman?.shown && <WomanCard woman={woman.shown} contextIso3={s.iso3} countryName={name} />}
        {layer && <p><strong>{name(s.iso3)}</strong><br />{layer.title}: {buildScale(layer).format(Number(figure.value))} ({figure.year})</p>}
      </div>
      {s.kind === 'testimony' && content.audio_only === true && files.some((f) => f.kind !== 'audio') && <p className="hint">She asked for audio only, so pictures and video are left out.</p>}
      {s.kind === 'notable_woman' && woman && !woman.shown && (
        <p className="error-box">She won’t appear: {name(s.iso3)} is too small to have a shape on the globe. Add her latitude and longitude.</p>
      )}
      {old && !live && figure.year < old.year && (
        <p className="error-box">This won’t show: the site already has a newer figure, from {old.year}.</p>
      )}
      {error && <p role="alert" className="error-box">{error}</p>}
      {current && <Comparison rows={compare(current, content, s.kind === 'notable_woman' && !!woman?.existing)} />}
      {!current && s.target_ref && !error && <p className="hint">Nothing on the site matches this yet, so it will be a new entry.</p>}
    </>
  );
}

function Comparison({ rows }: { rows: Difference[] }) {
  const changed = rows.filter((r) => r.changed);
  return (
    <>
      <h3>Compared with the site now</h3>
      {!changed.length ? <p className="muted">No differences.</p> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th scope="col">Field</th><th scope="col">Now</th><th scope="col">After publishing</th></tr></thead>
            <tbody>
              {changed.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  <td>{r.before ? <del>{r.before}</del> : <span className="muted">Empty</span>}</td>
                  <td>{r.after ? <ins>{r.after}</ins> : <span className="muted">Empty</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {changed.length > 0 && rows.length > changed.length && <p className="hint">The other {rows.length - changed.length} fields stay the same.</p>}
    </>
  );
}

const NAMED: Record<string, string> = { anonymous: 'Anonymous', pseudonym: 'A made-up name', first_name: 'First name only', named: 'Full name' };

function PrivateDetails({ data, reload }: { data: Loaded; reload: () => Promise<void> }) {
  const { consent: c, details: d, media, formUrl } = data;
  const asked = [d?.audio_only && 'audio only', d?.voice_altered && 'voice altered', d?.face_blur_required && 'face blurred'].filter(Boolean).join(', ');
  return (
    <section className="card">
      <h2>Private details</h2>
      <p className="hint">Never published. File links stop working after 5 minutes. <button type="button" className="link" onClick={() => void reload()}>Refresh them</button></p>
      <h3>Consent</h3>
      {!c ? <p className="error-box">No consent has been recorded. This can’t be approved.</p> : (
        <dl className="facts">
          <dt>Signed form</dt><dd>{formUrl ? <a href={formUrl} target="_blank" rel="noreferrer">Open the form</a> : 'Missing. This can’t be approved.'}</dd>
          <dt>Can be shown</dt><dd>{c.scope_where}</dd>
          <dt>Agreed on</dt><dd>{formatDate(c.consent_date)}</dd>
          <dt>Show until</dt><dd>{c.scope_until ? formatDate(c.scope_until) : 'She withdraws'}</dd>
          <dt>Asked by</dt><dd>{c.collected_by}</dd>
          <dt>How to withdraw</dt><dd>{c.withdrawal_instructions}</dd>
        </dl>
      )}
      <h3>How she is named</h3>
      <p>{NAMED[d?.anonymity ?? ''] ?? 'Not given'}{d?.public_name && <>: shown as “{d.public_name}”</>}</p>
      <h3>Recorded and checked by</h3>
      <p>{[d?.curator_name, d?.curator_org].filter(Boolean).join(', ') || 'Not given'}</p>
      {asked && <p className="content-note">She asked for: {asked}.</p>}
      <h3>Files</h3>
      {!media.length && <p className="muted">None. This testimony is text only.</p>}
      {media.map((m) => (
        <div className="media" key={m.id}>
          {m.kind === 'audio' && m.url && <audio controls preload="none" src={m.url} />}
          {m.kind === 'image' && m.url && <img src={m.url} alt={m.alt_text ?? 'Not described yet'} />}
          {m.provider && !m.url && <a href={m.provider === 'youtube' ? `https://www.youtube.com/watch?v=${m.provider_ref}` : `https://vimeo.com/${m.provider_ref}`} target="_blank" rel="noreferrer">Watch the linked video</a>}
        </div>
      ))}
    </section>
  );
}

type Decide = (decision: 'approved' | 'rejected' | 'changes_requested', reason: string | null, checklist: Record<string, boolean> | null) => Promise<void>;

function Decision({ testimony, asked, decide }: { testimony: boolean; asked: string; decide: Decide }) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = !testimony || CHECKLIST.every(([k]) => checked[k]);
  const go = async (...args: Parameters<Decide>) => { setBusy(true); await decide(...args); setBusy(false); };
  return (
    <section className="card">
      <h2>Your decision</h2>
      {testimony && (
        <fieldset>
          <legend>Before approving, confirm each of these</legend>
          {CHECKLIST.map(([k, label]) => <Check key={k} label={k === 'anonymity_honoured' && asked ? `${label} She asked for: ${asked}.` : label} checked={!!checked[k]} onChange={(v) => setChecked({ ...checked, [k]: v })} />)}
        </fieldset>
      )}
      <button type="button" disabled={busy || !ready} onClick={() => go('approved', null, testimony ? checked : null)}>Approve</button>
      <p className="hint">Approving doesn’t make it public. You publish it in the next step.</p>
      <Field label="Or say what needs to change, or why it is rejected" hint="The contributor will see this." value={reason} onChange={setReason} rows={3} maxLength={5000} required />
      <div className="actions">
        <button type="button" className="secondary" disabled={busy || !reason.trim()} onClick={() => go('changes_requested', reason, null)}>Ask for changes</button>
        <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={() => {
          if (window.confirm('Reject this? It cannot be reopened.')) void go('rejected', reason, null);
        }}>Reject</button>
      </div>
    </section>
  );
}

function Publish({ label, note, publish }: { label: string; note: string; publish: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => { e.preventDefault(); setBusy(true); await publish(); setBusy(false); };
  return (
    <form className="card" onSubmit={go}>
      <h2>Publish</h2>
      <p>{note}</p>
      <button type="submit" disabled={busy}>{label}</button>
    </form>
  );
}
