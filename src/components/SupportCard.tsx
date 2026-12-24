import type { SupportService } from '../lib/publications';

export default function SupportCard({ service: s }: { service: SupportService }) {
  return (
    <li>
      <strong>{s.name}</strong>
      {s.description && <p>{s.description}</p>}
      <p>
        {s.phone && <a href={`tel:${s.phone.replace(/[^\d+*#]/g, '')}`}>{s.phone}</a>}
        {s.phone && s.url && ' · '}
        {s.url && <a href={s.url} target="_blank" rel="noreferrer">Website</a>}
      </p>
      <p className="muted small">
        {s.languages.length > 0 && `Languages: ${s.languages.join(', ')}. `}
        {s.last_checked ? `Last checked ${new Date(s.last_checked).toLocaleDateString('en-GB', { dateStyle: 'medium' })}.` : 'Not checked recently.'}
      </p>
    </li>
  );
}
