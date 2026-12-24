// Women who asked not to be listed. Their Wikidata IDs come from the
// EXCLUDED_WOMEN setting (.env here, an Actions secret on GitHub), never from a
// file in this public repository: that would announce who had asked.

/** @returns {Set<string>} Throws if anything in the list isn't a Wikidata ID, so a typo can't be missed. */
export function parseLeaveOut(text = '') {
  const ids = text.split(/[\s,]+/).filter(Boolean).map((s) => s.toUpperCase());
  const bad = ids.filter((id) => !/^Q[1-9]\d*$/.test(id)).length;
  if (bad) throw new Error(`EXCLUDED_WOMEN: ${bad} of ${ids.length} entries are not Wikidata IDs such as Q42`);
  return new Set(ids);
}

/** The notable-women file without them, with the country totals put right. */
export function applyLeaveOut(file, leaveOut) {
  const women = file.women.filter((w) => !leaveOut.has(w.id));
  if (women.length === file.women.length) return file;
  const perCountry = structuredClone(file.perCountry);
  for (const w of file.women) {
    if (!leaveOut.has(w.id)) continue;
    for (const iso3 of w.countries) {
      if (!perCountry[iso3]) continue;
      perCountry[iso3].selected--;
      if (!w.hasEnglishWikipedia) perCountry[iso3].withoutEnglishWikipedia--;
    }
  }
  return { ...file, perCountry, women };
}
