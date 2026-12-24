import { useState } from 'react';
import type { TestimonyMedia } from '../lib/data';
import { embedUrl } from '../lib/videoLink';

/** A recording, picture or linked video. Nothing loads or plays until asked, except pictures. */
export default function MediaPlayer({ media: m, title }: { media: TestimonyMedia; title: string }) {
  const [playing, setPlaying] = useState(false);
  if (m.kind === 'audio') {
    return <div className="media-item"><audio controls preload="none" src={m.url} aria-label={`Recording: ${title}`} /></div>;
  }
  if (m.kind === 'image') return <div className="media-item"><img src={m.url} alt={m.alt ?? ''} loading="lazy" /></div>;

  const embed = embedUrl(m.url);
  if (!embed) return null;
  const site = embed.includes('vimeo') ? 'Vimeo' : 'YouTube';
  return (
    <div className="media-item">
      {playing ? <iframe src={embed} title={`Video: ${title}`} allow="fullscreen; encrypted-media" referrerPolicy="strict-origin-when-cross-origin" /> : (
        <>
          <button type="button" onClick={() => setPlaying(true)}>Load the video from {site}</button>
          <p className="muted small">{site} will know that you watched it.</p>
        </>
      )}
    </div>
  );
}
