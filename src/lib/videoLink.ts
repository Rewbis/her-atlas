/** Read an unlisted YouTube or Vimeo address. Returns null if it isn't one. */
export function parseVideoLink(text: string): { provider: 'youtube' | 'vimeo'; ref: string } | null {
  let u: URL;
  try { u = new URL(text.trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const path = u.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host === 'youtube.com') {
    const id = host === 'youtu.be' ? path[0]
      : path[0] === 'watch' ? u.searchParams.get('v')
      : ['shorts', 'embed', 'live'].includes(path[0]) ? path[1] : null;
    return id && /^[\w-]{11}$/.test(id) ? { provider: 'youtube', ref: id } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const rest = path[0] === 'video' ? path.slice(1) : path;
    if (!/^\d+$/.test(rest[0] ?? '')) return null;
    // Unlisted Vimeo videos need a second code as well as the number.
    const hash = rest[1] ?? u.searchParams.get('h');
    if (hash && !/^[0-9a-f]+$/i.test(hash)) return null;
    return { provider: 'vimeo', ref: hash ? `${rest[0]}/${hash}` : rest[0] };
  }
  return null;
}

/** The privacy-friendlier player address for a video, or null if it isn't one we know. */
export function embedUrl(url: string): string | null {
  const v = parseVideoLink(url);
  if (!v) return null;
  if (v.provider === 'youtube') return `https://www.youtube-nocookie.com/embed/${v.ref}`;
  const [id, hash] = v.ref.split('/');
  return `https://player.vimeo.com/video/${id}?dnt=1${hash ? `&h=${hash}` : ''}`;
}
