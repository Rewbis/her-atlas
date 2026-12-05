// Picks a balanced set of notable women per country from a candidate pool.
//
// Pure sitelink ranking over-represents actors, singers and royalty, and women
// covered by English Wikipedia. This greedy picker starts from prominence
// (log sitelinks) but:
//   - penalises repeating an occupation already picked,
//   - reserves a share of places for women with no English Wikipedia article,
//   - lightly penalises crowding into a single century.
// It is deterministic: same input, same output.

/**
 * @typedef {{ id: string, sitelinks: number, hasEn: boolean, occs: string[], birthYear: number|null }} Candidate
 * @param {Candidate[]} candidates
 * @param {{ target?: number, nonEnShare?: number, occPenalty?: number, centuryPenalty?: number, nonEnBonus?: number }} [opts]
 * @returns {Candidate[]}
 */
export function selectWomen(candidates, opts = {}) {
  const { target = 30, nonEnShare = 1 / 3, occPenalty = 1.2, centuryPenalty = 0.15, nonEnBonus = 2 } = opts;

  // De-duplicate by id (the two candidate pools overlap).
  const byId = new Map();
  for (const c of candidates) if (!byId.has(c.id)) byId.set(c.id, c);
  const pool = [...byId.values()].sort((a, b) => b.sitelinks - a.sitelinks || a.id.localeCompare(b.id));

  const nonEnAvailable = pool.filter((c) => !c.hasEn).length;
  const nonEnQuota = Math.min(Math.round(target * nonEnShare), nonEnAvailable);

  const chosen = [];
  const occCount = new Map();
  const centuryCount = new Map();
  let nonEnChosen = 0;
  const NO_OCC = '__none__';

  while (chosen.length < target && pool.length) {
    let best = -1;
    let bestScore = -Infinity;
    const slotsLeft = target - chosen.length;
    const nonEnNeeded = nonEnQuota - nonEnChosen;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      // Once the remaining slots are all needed for the quota, only non-English candidates qualify.
      if (c.hasEn && nonEnNeeded >= slotsLeft) continue;
      let score = Math.log1p(c.sitelinks);
      const occs = c.occs.length ? c.occs : [NO_OCC];
      score -= occPenalty * Math.max(...occs.map((o) => occCount.get(o) ?? 0));
      if (c.birthYear != null) score -= centuryPenalty * (centuryCount.get(Math.floor(c.birthYear / 100)) ?? 0);
      if (!c.hasEn && nonEnNeeded > 0) score += nonEnBonus;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) break;
    const [c] = pool.splice(best, 1);
    chosen.push(c);
    for (const o of c.occs.length ? c.occs : [NO_OCC]) occCount.set(o, (occCount.get(o) ?? 0) + 1);
    if (c.birthYear != null) {
      const k = Math.floor(c.birthYear / 100);
      centuryCount.set(k, (centuryCount.get(k) ?? 0) + 1);
    }
    if (!c.hasEn) nonEnChosen++;
  }
  return chosen;
}
