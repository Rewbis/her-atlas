import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Field } from '../contribute/fields';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

async function send(body: Record<string, string>): Promise<string> {
  const res = await fetch(`${url}/rest/v1/rpc/submit_complaint`, {
    method: 'POST', headers: { apikey: key!, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => null);
  if (res?.ok) return (await res.json()) as string;
  if (res?.status === 429) throw new Error('The form is very busy. Your message was not sent. Please try again in an hour.');
  throw new Error('Your message was not sent. Check your connection and try again.');
}

export default function ComplaintForm() {
  const [kind, setKind] = useState('');
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');
  const thanks = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (reference) thanks.current?.focus(); }, [reference]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { setReference(await send({ p_kind: kind, p_message: message, p_name: name, p_contact: contact })); }
    catch (err) { setError((err as Error).message); }
    setBusy(false);
  };

  if (!url || !key) return <p role="alert" className="error-box">This form is not set up on this site yet.</p>;
  if (reference) {
    return (
      <section className="card">
        <h2 ref={thanks} tabIndex={-1}>We have your message</h2>
        <p>Your reference is <strong>{reference}</strong>. Please keep it.</p>
        <p>{contact.trim() ? 'We will reply using the contact you gave.' : 'You did not leave a contact, so we can’t reply, but we will read it.'}</p>
      </section>
    );
  }
  return (
    <form className="card" onSubmit={(e) => void submit(e)}>
      <h2>Complain, or ask about your information</h2>
      <p>Use this form to complain about how we have used your personal information, or to ask us to show, correct or remove it. You can write in any language. If you prefer, email <a href="mailto:mr.wstrmn@gmail.com">mr.wstrmn@gmail.com</a>.</p>
      <p>Only the people who approve content for this site can read it. This form is not for emergencies: if you are in danger, contact your local emergency services.</p>
      <Field label="What is this?" value={kind} onChange={setKind} required
        options={[{ value: 'complaint', label: 'A complaint' }, { value: 'request', label: 'A request about my information' }]} />
      <Field label="Your message" hint="Say which page or entry it is about. Please leave out private details we don’t need."
        value={message} onChange={setMessage} required rows={7} maxLength={5000} />
      <Field label="Your name" value={name} onChange={setName} maxLength={200} />
      <Field label="How can we reach you safely?" hint="An email address or phone number that only you see. Without one we can’t reply."
        value={contact} onChange={setContact} maxLength={300} />
      {error && <p role="alert" className="error-box">{error}</p>}
      <div className="actions"><button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button></div>
      <p className="hint"><a href="/privacy.html">How we use your information</a></p>
    </form>
  );
}
