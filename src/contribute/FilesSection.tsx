import { useId, useState } from 'react';
import { callServer, db, errorText, explain, must } from './api';
import { Field } from './fields';
import { parseVideoLink } from '../lib/videoLink';

export interface Media {
  id: string;
  kind: string;
  provider: string | null;
  provider_ref: string | null;
  review_path: string | null;
  bytes: number | null;
  alt_text: string | null;
}

const MB = 1024 * 1024;
const fileSize = (n: number) => (n < MB / 10 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / MB).toFixed(1)} MB`);
const LIMIT = { media: 50 * MB, consent: 20 * MB };
const TYPES: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf',
};
const ACCEPT = { media: '.mp3,.m4a,.wav,.jpg,.jpeg,.png,.webp', consent: '.pdf,.jpg,.jpeg,.png' };

interface Props {
  submissionId: string | null;
  userId: string;
  media: Media[];
  formPath: string | null;
  hasConsent: boolean;
  editable: boolean;
  reload: () => Promise<void>;
}

export default function FilesSection({ submissionId, userId, media, formPath, hasConsent, editable, reload }: Props) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const run = async (label: string, action: () => Promise<unknown>, message: string) => {
    setBusy(label); setError(''); setDone('');
    try { await action(); await reload(); setDone(message); } catch (e) { setError(errorText(e)); }
    setBusy('');
  };

  const upload = (file: File, purpose: 'media' | 'consent') => run('Uploading and removing hidden details…', async () => {
    const type = TYPES[file.name.split('.').pop()?.toLowerCase() ?? ''];
    if (!type || !ACCEPT[purpose].includes(file.name.split('.').pop()!.toLowerCase())) {
      throw new Error(purpose === 'consent' ? 'Choose a PDF, JPEG or PNG.' : 'Choose an MP3, M4A, WAV, JPEG, PNG or WebP file.');
    }
    if (file.size > LIMIT[purpose]) throw new Error(`That file is too big. The limit is ${LIMIT[purpose] / MB} MB.`);
    // A random name: the original file name may identify someone.
    const path = `${userId}/${submissionId}/${crypto.randomUUID()}`;
    const { error: e } = await db.storage.from('quarantine').upload(path, file, { contentType: type });
    if (e) throw new Error('The upload failed. Check your connection and try again.');
    await callServer('uploads', { action: 'process', submission_id: submissionId, path, purpose });
  }, purpose === 'consent' ? 'Signed form added.' : 'File added.');

  const addLink = () => run('Adding…', async () => {
    const v = parseVideoLink(link);
    if (!v) throw new Error('That isn’t a YouTube or Vimeo video address.');
    const r = await db.from('media_assets').insert({ submission_id: submissionId, kind: 'video', provider: v.provider, provider_ref: v.ref }).select('id').single();
    if (r.error) throw new Error(explain(r.error));
    setLink('');
  }, 'Video link added.');

  const remove = (m: Media) => run('Removing…', async () => {
    if (m.review_path) await callServer('uploads', { action: 'remove_media', media_id: m.id });
    else must(await db.from('media_assets').delete().eq('id', m.id).select('id').single());
  }, 'Removed.');

  const describe = (m: Media, alt: string) => run('Saving…', async () => {
    must(await db.from('media_assets').update({ alt_text: alt.trim() || null }).eq('id', m.id).select('id').single());
  }, 'Description saved.');

  return (
    <section className="card">
      <h2>Files</h2>
      {!submissionId ? <p className="muted">Save the draft first, then add files here.</p> : (
        <>
          <p className="hint">Hidden details such as location, dates and device names are removed from every file before anyone sees it. What can be seen or heard in it is not changed.</p>

          <h3>Signed consent form</h3>
          <p>{formPath ? 'Added. Only approvers can open it.' : 'Not added yet.'}</p>
          {editable && (hasConsent
            ? <FileInput label={formPath ? 'Replace the form' : 'Add the form'} hint="PDF, JPEG or PNG, up to 20 MB." accept={ACCEPT.consent} disabled={!!busy} onFile={(f) => upload(f, 'consent')} />
            : <p className="hint">Fill in “Her consent” above and save the draft first.</p>)}

          <h3>Recording or pictures</h3>
          {media.length === 0 && <p className="muted">None. A testimony can be text only.</p>}
          <ul className="rows">
            {media.map((m) => (
              <li key={m.id}>
                <span>{m.review_path ? `${m.kind === 'audio' ? 'Audio' : 'Image'} (${fileSize(m.bytes ?? 0)})` : `${m.provider === 'vimeo' ? 'Vimeo' : 'YouTube'} video ${m.provider_ref}`}</span>
                {editable && <button type="button" className="secondary" disabled={!!busy} onClick={() => remove(m)}>Remove</button>}
                {m.kind === 'image' && <AltText key={m.alt_text} media={m} editable={editable} disabled={!!busy} save={describe} />}
              </li>
            ))}
          </ul>
          {editable && (
            <>
              <FileInput label="Add audio or an image" hint="MP3, M4A, WAV, JPEG, PNG or WebP, up to 50 MB." accept={ACCEPT.media} disabled={!!busy} onFile={(f) => upload(f, 'media')} />
              <Field label="Or link to a video" type="url" value={link} onChange={setLink}
                hint="An unlisted YouTube or Vimeo address. We can’t remove hidden details from a linked video, so check that it shows nothing that could identify where she is." />
              <button type="button" className="secondary" disabled={!!busy || !link.trim()} onClick={addLink}>Add link</button>
            </>
          )}
        </>
      )}
      {error && <p role="alert" className="error-box">{error}</p>}
      <p role="status" className="done">{busy || done}</p>
    </section>
  );
}

function AltText({ media, editable, disabled, save }: { media: Media; editable: boolean; disabled: boolean; save: (m: Media, alt: string) => void }) {
  const [alt, setAlt] = useState(media.alt_text ?? '');
  if (!editable) return <p className="muted small">{media.alt_text ?? 'No description yet.'}</p>;
  return (
    <div className="alt-text">
      <Field label="Describe the picture" hint="Public. Read aloud to people who can’t see it. Don’t name anyone who hasn’t agreed." value={alt} onChange={setAlt} maxLength={500} required />
      <button type="button" className="secondary" disabled={disabled || alt.trim() === (media.alt_text ?? '')} onClick={() => save(media, alt)}>Save description</button>
    </div>
  );
}

function FileInput({ label, hint, accept, disabled, onFile }: { label: string; hint: string; accept: string; disabled: boolean; onFile: (f: File) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <p className="hint" id={`${id}-hint`}>{hint}</p>
      <input id={id} type="file" accept={accept} disabled={disabled} aria-describedby={`${id}-hint`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    </div>
  );
}
