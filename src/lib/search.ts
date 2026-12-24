export interface CountryOption { iso3: string; name: string }

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Countries matching what was typed, ignoring accents and punctuation. Names starting with it come first. */
export function searchCountries(all: CountryOption[], typed: string, limit = 8): CountryOption[] {
  const q = plain(typed);
  if (!q) return [];
  const rank = (c: CountryOption) => {
    const n = plain(c.name);
    if (n.startsWith(q)) return 0;
    if (n.includes(` ${q}`)) return 1;
    if (c.iso3.toLowerCase() === q) return 1;
    return n.includes(q) ? 2 : 3;
  };
  return all.map((c) => ({ c, r: rank(c) })).filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.c.name.localeCompare(b.c.name, 'en')).slice(0, limit).map((x) => x.c);
}
