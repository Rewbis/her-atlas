import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import SupportCard from '../components/SupportCard';
import type { SupportService } from '../lib/publications';
import { db, errorText, must } from './api';
import { Field } from './fields';

const today = () => new Date().toISOString().slice(0, 10);
const blank = (iso3 = '') => ({ iso3, name: '', description: '', url: '', phone: '', languages: '', last_checked: today() });
type Form = ReturnType<typeof blank>;

/** Approvers keep the public list of support services for each country. */
export default function SupportServices({ names }: { names: Record<string, string> }) {
  const [rows, setRows] = useState<SupportService[] | null>(null);
  const [country, setCountry] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setRows(must(await db.from('support_services').select('id, iso3, name, description, url, phone, languages, last_checked')
      .order('iso3').order('sort_order').order('name')) as SupportService[]);
  }, []);
  useEffect(() => {
    void (async () => { try { await load(); } catch (e) { setError(errorText(e)); } })();
  }, [load]);

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true); setError(''); setDone('');
    try { await action(); await load(); setDone(message); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const set = (key: keyof Form) => (v: string) => setForm((f) => ({ ...f, [key]: v }));

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const text = (s: string) => s.trim() || null;
      const row = {
        iso3: form.iso3, name: form.name.trim(), description: text(form.description), url: text(form.url), phone: text(form.phone),
        languages: form.languages.split(',').map((x) => x.trim()).filter(Boolean), last_checked: form.last_checked || null,
      };
      if (!row.url && !row.phone) throw new Error('Add a website or a phone number.');
      if (row.url && !/^https:\/\/\S+$/.test(row.url)) throw new Error('The website should start with https://');
      const q = db.from('support_services');
      must(await (editing ? q.update(row).eq('id', editing) : q.insert(row)).select('id').single());
      setForm(blank(form.iso3)); setEditing(null);
    }, editing ? 'Saved.' : 'Added.');
  };
  const edit = (s: SupportService) => {
    setEditing(s.id); setError(''); setDone('');
    setForm({
      iso3: s.iso3, name: s.name, description: s.description ?? '', url: s.url ?? '', phone: s.phone ?? '',
      languages: s.languages.join(', '), last_checked: s.last_checked ?? '',
    });
    heading.current?.focus();
  };

  const options = Object.entries(names).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  const used = options.filter((o) => rows?.some((r) => r.iso3 === o.value));
  const shown = rows?.filter((r) => !country || r.iso3 === country);

  return (
    <>
      <form className="card" onSubmit={save}>
        <h2 ref={heading} tabIndex={-1}>{editing ? 'Edit a support service' : 'Add a support service'}</h2>
        <p className="hint">Shown to everyone in the country’s panel straight away. Check that the service is real, open and safe to contact.</p>
        <Field label="Country" value={form.iso3} onChange={set('iso3')} options={options} required />
        <Field label="Name" value={form.name} onChange={set('name')} required maxLength={200} />
        <Field label="What it offers" value={form.description} onChange={set('description')} rows={2} maxLength={1000} />
        <div className="field-row">
          <Field label="Website" type="url" hint="Add this, a phone number, or both." value={form.url} onChange={set('url')} />
          <Field label="Phone" value={form.phone} onChange={set('phone')} maxLength={50} />
        </div>
        <div className="field-row">
          <Field label="Languages" hint="Separate with commas." value={form.languages} onChange={set('languages')} />
          <Field label="Last checked" type="date" value={form.last_checked} onChange={set('last_checked')} />
        </div>
        {error && <p role="alert" className="error-box">{error}</p>}
        <p role="status" className="done">{done}</p>
        <div className="actions">
          <button type="submit" disabled={busy}>{editing ? 'Save changes' : 'Add service'}</button>
          {editing && <button type="button" className="secondary" onClick={() => { setEditing(null); setForm(blank()); }}>Cancel</button>}
        </div>
      </form>

      <section className="card">
        <h2>Listed services</h2>
        {used.length > 1 && <Field label="Show" any="Every country" value={country} onChange={setCountry} options={used} />}
        {!shown ? <p>Loading…</p> : !shown.length && <p className="muted">None yet.</p>}
        {[...new Set(shown?.map((s) => s.iso3))].map((iso3) => (
          <div key={iso3}>
            <h3>{names[iso3] ?? iso3}</h3>
            {shown!.filter((s) => s.iso3 === iso3).map((s) => (
              <div key={s.id}>
                <ul className="support-list"><SupportCard service={s} /></ul>
                <div className="actions">
                  <button type="button" className="secondary" disabled={busy} onClick={() => edit(s)} aria-label={`Edit ${s.name}`}>Edit</button>
                  <button type="button" className="danger" disabled={busy} aria-label={`Remove ${s.name}`} onClick={() => {
                    if (window.confirm(`Remove ${s.name} from the site?`)) {
                      void run(async () => { must(await db.from('support_services').delete().eq('id', s.id).select('id').single()); if (editing === s.id) { setEditing(null); setForm(blank()); } }, 'Removed.');
                    }
                  }}>Remove</button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </section>
    </>
  );
}
