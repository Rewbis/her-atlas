// The editor's form (all text, as typed) and its translation to database rows.
import type { Kind, Submission } from './api';

export interface Form {
  iso3: string; publishAfter: string;
  // testimony
  title: string; language: string; transcript: string; translation: string; translatedBy: string;
  anonymity: 'named' | 'first_name' | 'pseudonym' | 'anonymous'; publicName: string;
  audioOnly: boolean; voiceAltered: boolean; faceBlur: boolean; warnings: string[];
  curatorName: string; curatorOrg: string;
  scopeWhere: string; scopeUntil: string; consentDate: string; collectedBy: string; withdrawal: string;
  // notable woman
  name: string; born: string; died: string; occupations: string; description: string;
  place: string; lat: string; lng: string; qid: string; sources: string;
  // indicator correction
  indicatorId: string; value: string; year: string; sourceUrl: string; note: string;
}

export const blankForm: Form = {
  iso3: '', publishAfter: '',
  title: '', language: '', transcript: '', translation: '', translatedBy: '',
  anonymity: 'anonymous', publicName: '', audioOnly: false, voiceAltered: false, faceBlur: false, warnings: [],
  curatorName: '', curatorOrg: '', scopeWhere: '', scopeUntil: '', consentDate: '', collectedBy: '', withdrawal: '',
  name: '', born: '', died: '', occupations: '', description: '', place: '', lat: '', lng: '', qid: '', sources: '',
  indicatorId: '', value: '', year: '', sourceUrl: '', note: '',
};

const text = (s: string) => s.trim() || null;
const lines = (s: string, by: RegExp) => s.split(by).map((x) => x.trim()).filter(Boolean);

function need(value: string, message: string): string {
  if (!value.trim()) throw new Error(message);
  return value.trim();
}

function num(s: string, label: string, whole = false): number | null {
  if (!s.trim()) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || (whole && !Number.isInteger(n))) throw new Error(`${label} must be a ${whole ? 'whole ' : ''}number.`);
  return n;
}

function webAddress(s: string): string {
  if (!/^https?:\/\/\S+$/.test(s)) throw new Error(`“${s}” is not a full web address. It should start with https://`);
  return s;
}

/** Details row for the kind's table. Throws a readable error if something is missing or wrong. */
export function detailsRow(kind: Kind, f: Form): Record<string, unknown> {
  if (kind === 'testimony') {
    const anonymous = f.anonymity === 'anonymous';
    const language = need(f.language, 'Add the language code.');
    if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)) throw new Error('The language should be a code such as en, pt-BR or yue.');
    return {
      title: need(f.title, 'Add a title.'), language, transcript: text(f.transcript),
      translation_en: text(f.translation),
      translated_by: f.translation.trim() ? need(f.translatedBy, 'Say who translated it.') : null,
      anonymity: f.anonymity,
      public_name: anonymous ? null : need(f.publicName, 'Add the name to show, or choose Anonymous.'),
      audio_only: f.audioOnly, voice_altered: f.voiceAltered, face_blur_required: f.faceBlur,
      content_warnings: f.warnings, curator_name: text(f.curatorName), curator_org: text(f.curatorOrg),
    };
  }
  if (kind === 'notable_woman') {
    const lat = num(f.lat, 'Latitude');
    const lng = num(f.lng, 'Longitude');
    if ((lat === null) !== (lng === null)) throw new Error('Fill in both latitude and longitude, or neither.');
    const born = num(f.born, 'Year born', true);
    const died = num(f.died, 'Year died', true);
    if (born !== null && died !== null && died < born) throw new Error('The year she died is before the year she was born.');
    const qid = f.qid.trim().toUpperCase();
    if (qid && !/^Q[1-9]\d*$/.test(qid)) throw new Error('A Wikidata ID is the letter Q and a number, such as Q7259.');
    const occupations = lines(f.occupations, /,/);
    if (occupations.length > 10) throw new Error('List up to 10 occupations.');
    return {
      name: need(f.name, 'Add her name.'), born, died, occupations, description: text(f.description),
      place: text(f.place), lat, lng, wikidata_qid: qid || null, source_urls: lines(f.sources, /\s+/).map(webAddress),
    };
  }
  need(f.indicatorId, 'Choose which figure this corrects.');
  need(f.value, 'Add the correct value.');
  need(f.year, 'Add the year.');
  return {
    indicator_id: f.indicatorId, value: num(f.value, 'The value'), year: num(f.year, 'The year', true),
    source_url: webAddress(need(f.sourceUrl, 'Add a source.')), note: text(f.note),
  };
}

/** Consent row, or null if nothing has been filled in yet. */
export function consentRow(f: Form, exists: boolean): Record<string, unknown> | null {
  if (!exists && ![f.scopeWhere, f.scopeUntil, f.consentDate, f.collectedBy, f.withdrawal].some((v) => v.trim())) return null;
  const missing = 'Consent is only partly filled in. Add where it can be shown, the date, who asked, and how she can withdraw.';
  const row = {
    scope_where: need(f.scopeWhere, missing), consent_date: need(f.consentDate, missing),
    collected_by: need(f.collectedBy, missing), withdrawal_instructions: need(f.withdrawal, missing),
    scope_until: f.scopeUntil || null,
  };
  if (row.scope_until && row.scope_until < row.consent_date) throw new Error('“Show until” is before the date she agreed.');
  return row;
}

/** The existing record this corrects, if any. */
export function targetRef(kind: Kind, f: Form): string | null {
  if (kind === 'indicator_correction' && f.indicatorId) return `indicator:${f.indicatorId}:${f.iso3}`;
  if (kind === 'notable_woman' && f.qid.trim()) return `wikidata:${f.qid.trim().toUpperCase()}`;
  return null;
}

/** Fill the form from saved rows. */
export function formFrom(s: Submission, d: Record<string, unknown> | null, c: Record<string, string | null> | null): Form {
  const t = (key: string) => (d?.[key] == null ? '' : String(d[key]));
  const list = (key: string) => (Array.isArray(d?.[key]) ? (d[key] as string[]) : []);
  return {
    iso3: s.iso3, publishAfter: s.publish_after?.slice(0, 10) ?? '',
    title: t('title'), language: t('language'), transcript: t('transcript'),
    translation: t('translation_en'), translatedBy: t('translated_by'),
    anonymity: (t('anonymity') || 'anonymous') as Form['anonymity'], publicName: t('public_name'),
    audioOnly: d?.audio_only === true, voiceAltered: d?.voice_altered === true, faceBlur: d?.face_blur_required === true,
    warnings: list('content_warnings'), curatorName: t('curator_name'), curatorOrg: t('curator_org'),
    scopeWhere: c?.scope_where ?? '', scopeUntil: c?.scope_until ?? '', consentDate: c?.consent_date ?? '',
    collectedBy: c?.collected_by ?? '', withdrawal: c?.withdrawal_instructions ?? '',
    name: t('name'), born: t('born'), died: t('died'), occupations: list('occupations').join(', '),
    description: t('description'), place: t('place'), lat: t('lat'), lng: t('lng'), qid: t('wikidata_qid'),
    sources: list('source_urls').join('\n'),
    indicatorId: t('indicator_id'), value: t('value'), year: t('year'), sourceUrl: t('source_url'), note: t('note'),
  };
}
