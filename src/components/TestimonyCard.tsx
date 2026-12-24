import type { Testimony } from '../lib/data';

/** A testimony as the public sees it. Used in the country panel and the review preview. */
export default function TestimonyCard({ testimony: t }: { testimony: Testimony }) {
  const text = t.translationEn ? (
    <>
      <p>{t.translationEn}</p>
      <p className="muted small">Translated by {t.translatedBy}</p>
      <details>
        <summary>Read the original</summary>
        <p className="testimony-body" lang={t.language}>{t.body}</p>
      </details>
    </>
  ) : <p className="testimony-body" lang={t.language}>{t.body}</p>;

  return (
    <article className={`testimony${t.placeholder ? ' is-placeholder' : ''}`}>
      {t.placeholder && <p className="placeholder-flag">Placeholder: not a real testimony</p>}
      <h4 lang={t.translationEn ? undefined : t.language}>{t.title}</h4>
      {t.contentNotes.length > 0 ? (
        <details>
          <summary>Content note: {t.contentNotes.join(', ')}. Show testimony</summary>
          {text}
        </details>
      ) : text}
      <p className="muted small">{t.attribution}</p>
    </article>
  );
}
