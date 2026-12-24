// Removes hidden metadata (EXIF, GPS, dates, device names, tags) from uploads.
//
// Approach: keep only the parts a file needs to display or play, and drop
// everything else, including parts we don't recognise. The type is detected
// from the bytes, never from the file name or the browser's claim. Anything
// malformed or unusual is refused rather than passed through.
//
// Not covered: what can be seen or heard in the content itself, and hidden
// marks inside the picture or sound data. Approvers check the content.
//
// Plain JavaScript with no platform APIs: runs in Supabase Edge Functions
// (Deno) and in Node for the tests.

export class RefusedFile extends Error {}
const refuse = (msg) => { throw new RefusedFile(msg); };

const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function detectType(b) {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(b, 1, 7) === 'PNG\r\n\x1a\n') return 'image/png';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return 'audio/wav';
  if (ascii(b, 0, 5) === '%PDF-') return 'application/pdf';
  if (ascii(b, 4, 4) === 'ftyp') return 'audio/mp4';
  if (ascii(b, 0, 3) === 'ID3' || mp3Frame(b, 0)) return 'audio/mpeg';
  return null;
}

export const EXTENSION = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'application/pdf': 'pdf',
};

/** Returns { type, bytes } with metadata removed, or throws RefusedFile. */
export async function strip(input, loadPdfLib) {
  const type = detectType(input);
  if (!type) refuse('This file type is not supported. Use JPEG, PNG, WebP, MP3, M4A, WAV or PDF.');
  try {
    const clean = {
      'image/jpeg': stripJpeg, 'image/png': stripPng, 'image/webp': stripWebp,
      'audio/wav': stripWav, 'audio/mpeg': stripMp3, 'audio/mp4': stripM4a,
      'application/pdf': async (b) => stripPdf(b, await loadPdfLib()),
    }[type];
    return { type, bytes: await clean(input) };
  } catch (e) {
    if (e instanceof RefusedFile) throw e;
    throw new RefusedFile('This file looks damaged and could not be cleaned. Try exporting it again.');
  }
}

// ---------- JPEG ----------

// Rotation is stored in EXIF. Keep that one harmless value so photos stay upright.
function exifOrientation(seg) {
  if (ascii(seg, 4, 6) !== 'Exif\0\0') return 1;
  const t = seg.subarray(10);
  if (t.length < 14) return 1;
  const dv = view(t);
  const le = ascii(t, 0, 2) === 'II';
  const ifd = dv.getUint32(4, le);
  if (ifd + 2 > t.length) return 1;
  const n = dv.getUint16(ifd, le);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) return 1;
    if (dv.getUint16(e, le) === 0x0112) {
      const v = dv.getUint16(e + 8, le);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

const orientationSegment = (o) => new Uint8Array([
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, // APP1 "Exif"
  0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, // big-endian TIFF, one entry
  0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0,
]);

export function stripJpeg(b) {
  const parts = [];
  let orientation = 1;
  let scans = 0;
  let at = 2;
  while (at < b.length) {
    if (b[at] !== 0xff) refuse('This JPEG is damaged.');
    while (b[at + 1] === 0xff) at++; // fill bytes
    const m = b[at + 1];
    if (m === 0xd9) {
      if (!scans) refuse('This JPEG has no picture data.');
      const head = [new Uint8Array([0xff, 0xd8])];
      if (orientation !== 1) head.push(orientationSegment(orientation));
      // Anything after the end marker (previews, motion photos) is dropped.
      return concat([...head, ...parts, new Uint8Array([0xff, 0xd9])]);
    }
    if (at + 4 > b.length) break;
    const len = (b[at + 2] << 8) | b[at + 3];
    const end = at + 2 + len;
    if (len < 2 || end > b.length) break;
    const seg = b.subarray(at, end);
    if (m === 0xe1) {
      if (orientation === 1) orientation = exifOrientation(seg);
    } else if (m === 0xe0) {
      if (ascii(seg, 4, 5) === 'JFIF\0' && seg.length >= 18) {
        const jfif = seg.slice(0, 18); // drop any embedded thumbnail
        jfif[2] = 0; jfif[3] = 16; jfif[16] = 0; jfif[17] = 0;
        parts.push(jfif);
      }
    } else if (m === 0xee) {
      if (ascii(seg, 4, 5) === 'Adobe') parts.push(seg.length === 16 ? seg : refuse('This JPEG is unusual and could not be cleaned.'));
    } else if (m === 0xda) {
      let e = end;
      while (e < b.length - 1 && !(b[e] === 0xff && b[e + 1] !== 0 && !(b[e + 1] >= 0xd0 && b[e + 1] <= 0xd7))) e++;
      parts.push(b.subarray(at, e));
      scans++;
      at = e;
      continue;
    } else if (m === 0xc4 || m === 0xdb || m === 0xdd || (m >= 0xc0 && m <= 0xcf && m !== 0xc8)) {
      parts.push(seg); // tables and frame headers
    } // everything else (colour profile, Photoshop data, comments...) is dropped
    at = end;
  }
  return refuse('This JPEG is incomplete.');
}

// ---------- PNG ----------

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'pHYs']);

export function stripPng(b) {
  const parts = [b.subarray(0, 8)];
  const dv = view(b);
  let at = 8;
  while (at + 12 <= b.length) {
    const end = at + 12 + dv.getUint32(at);
    if (end > b.length) break;
    const type = ascii(b, at + 4, 4);
    if (PNG_KEEP.has(type)) parts.push(b.subarray(at, end));
    if (type === 'IEND') return concat(parts);
    at = end;
  }
  return refuse('This PNG is incomplete.');
}

// ---------- RIFF: WebP and WAV ----------

function riffChunks(b) {
  const dv = view(b);
  const chunks = [];
  const limit = Math.min(b.length, 8 + dv.getUint32(4, true));
  let at = 12;
  while (at + 8 <= limit) {
    const size = dv.getUint32(at + 4, true);
    if (at + 8 + size > limit) refuse('This file is incomplete.');
    chunks.push({ id: ascii(b, at, 4), data: b.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return chunks;
}

function riffFile(form, chunks) {
  const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const u32 = (n) => { const u = new Uint8Array(4); view(u).setUint32(0, n, true); return u; };
  const body = chunks.flatMap(({ id, data }) => [enc(id), u32(data.length), data, new Uint8Array(data.length & 1)]);
  const size = 4 + body.reduce((n, p) => n + p.length, 0);
  return concat([enc('RIFF'), u32(size), enc(form), ...body]);
}

export function stripWebp(b) {
  const chunks = riffChunks(b);
  if (chunks.some((c) => c.id === 'ANIM' || c.id === 'ANMF')) refuse('Animated images are not supported.');
  const kept = chunks.filter((c) => ['VP8X', 'VP8 ', 'VP8L', 'ALPH'].includes(c.id)).map((c) => {
    if (c.id !== 'VP8X') return c;
    const data = c.data.slice();
    data[0] &= 0x10; // keep only the "has transparency" flag
    return { id: c.id, data };
  });
  if (!kept.some((c) => c.id === 'VP8 ' || c.id === 'VP8L')) refuse('This WebP has no picture data.');
  return riffFile('WEBP', kept);
}

export function stripWav(b) {
  const chunks = riffChunks(b);
  const fmt = chunks.find((c) => c.id === 'fmt ');
  const data = chunks.find((c) => c.id === 'data');
  if (!fmt || !data?.data.length) refuse('This WAV has no sound data.');
  return riffFile('WAVE', [fmt, data]);
}

// ---------- MP3 ----------

const KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** Length of the MPEG Layer III frame at `at`, or 0 if there isn't one. */
function mp3Frame(b, at) {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return 0;
  const version = (b[at + 1] >> 3) & 3;
  const layer = (b[at + 1] >> 1) & 3;
  const rate = RATES[version]?.[(b[at + 2] >> 2) & 3];
  const kbps = (version === 3 ? KBPS_V1 : KBPS_V2)[b[at + 2] >> 4];
  if (layer !== 1 || !rate || !kbps) return 0;
  return Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / rate) + ((b[at + 2] >> 1) & 1);
}

export function stripMp3(b) {
  let at = 0;
  while (ascii(b, at, 3) === 'ID3') {
    at += 10 + (((b[at + 6] & 127) << 21) | ((b[at + 7] & 127) << 14) | ((b[at + 8] & 127) << 7) | (b[at + 9] & 127));
  }
  // Keep only sound frames; tags before, between or after them are dropped.
  const parts = [];
  let frames = 0;
  let from = -1;
  const flush = () => { if (from >= 0) parts.push(b.subarray(from, at)); from = -1; };
  while (at < b.length) {
    const len = mp3Frame(b, at);
    const whole = len && at + len <= b.length;
    // Out of sync: need two frames in a row, so tag text isn't mistaken for sound.
    if (whole && (from >= 0 || mp3Frame(b, at + len) || at + len === b.length)) {
      if (from < 0) from = at;
      at += len;
      frames++;
    } else {
      flush();
      at++;
    }
  }
  flush();
  if (frames < 2) refuse('This MP3 has no sound data.');
  return concat(parts);
}

// ---------- M4A ----------

const MP4_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf', 'edts']);
const MP4_KEEP = new Set([
  ...MP4_CONTAINERS, 'mvhd', 'tkhd', 'mdhd', 'hdlr', 'smhd', 'dref', 'elst',
  'stsd', 'stts', 'ctts', 'stsc', 'stsz', 'stz2', 'stco', 'co64', 'stss', 'sgpd', 'sbgp',
]);

export function stripM4a(input) {
  // Sound positions are absolute offsets, so nothing may move: unwanted boxes
  // are overwritten with zeros and marked as free space.
  const b = input.slice();
  const dv = view(b);
  let soundTracks = 0;
  let hasData = false;

  const walk = (from, to, top) => {
    let at = from;
    while (at + 8 <= to) {
      let size = dv.getUint32(at);
      let head = 8;
      if (size === 1) { size = Number(dv.getBigUint64(at + 8)); head = 16; }
      if (size === 0 && top) size = to - at;
      if (size < head || at + size > to) refuse('This M4A file is incomplete.');
      const type = ascii(b, at + 4, 4);
      const body = at + head;
      const end = at + size;

      if (top && type === 'moof') refuse('This kind of M4A is not supported. Export it as MP3 or WAV.');
      if (top ? type === 'moov' : MP4_CONTAINERS.has(type)) {
        walk(body, end, false);
      } else if (top && type === 'mdat') {
        hasData = true;
      } else if (top && type === 'ftyp') {
        // format marker, needed
      } else if (!top && MP4_KEEP.has(type)) {
        if (type === 'mvhd' || type === 'tkhd' || type === 'mdhd') {
          b.fill(0, body + 4, body + 4 + (b[body] === 1 ? 16 : 8)); // created/modified times
        } else if (type === 'hdlr') {
          if (ascii(b, body + 8, 4) !== 'soun') {
            refuse('This file contains more than sound (for example video). Export it as MP3 or WAV.');
          }
          soundTracks++;
          b.fill(0, body + 12, end); // handler name, often a device or app
        }
      } else {
        b.set([0x66, 0x72, 0x65, 0x65], at + 4); // "free"
        b.fill(0, body, end);
      }
      at = end;
    }
    if (top && at < to) b.fill(0, at, to);
  };
  walk(0, b.length, true);

  if (soundTracks !== 1 || !hasData) refuse('This M4A has no usable sound. Export it as MP3 or WAV.');
  return b;
}

// ---------- PDF (consent forms) ----------

export async function stripPdf(b, { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, PDFRef }) {
  let src;
  try {
    src = await PDFDocument.load(b, { updateMetadata: false });
  } catch (e) {
    return refuse(/encrypt/i.test(String(e?.message))
      ? 'This PDF is password-protected. Remove the password and try again.'
      : 'This PDF could not be read. Try exporting it again, or upload a photo of the form.');
  }
  // Copy pages into a new document: author, dates, attachments, scripts and
  // earlier saved versions are not referenced by pages, so they stay behind.
  const out = await PDFDocument.create({ updateMetadata: false });
  for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
  if (!out.getPageCount()) refuse('This PDF has no pages.');

  const name = (n) => PDFName.of(n);
  const cleanDict = (d) => {
    for (const k of ['Metadata', 'PieceInfo', 'LastModified', 'AA', 'A', 'Thumb']) d.delete(name(k));
    // Who wrote a comment, and when.
    if (d.get(name('Rect'))) for (const k of ['T', 'M', 'CreationDate', 'NM']) d.delete(name(k));
    for (const [, v] of d.entries()) cleanValue(v);
  };
  const cleanValue = (v) => {
    if (v instanceof PDFDict) cleanDict(v);
    else if (v instanceof PDFArray) v.asArray().forEach(cleanValue);
  };
  const ctx = out.context;
  for (const page of out.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const ref = annots.get(i);
      const a = ctx.lookup(ref);
      if (a instanceof PDFDict && ['FileAttachment', 'Popup', 'Sound', 'Movie', 'RichMedia'].includes(a.get(name('Subtype'))?.asString().slice(1))) {
        annots.remove(i);
        if (ref instanceof PDFRef) ctx.delete(ref);
      }
    }
  }
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const type = obj.dict.get(name('Type'))?.toString();
      if (type === '/Metadata' || type === '/EmbeddedFile') { ctx.delete(ref); continue; }
      cleanDict(obj.dict);
      // Scanned pages are often whole JPEG photos, with their own EXIF.
      let filter = obj.dict.get(name('Filter'));
      if (filter instanceof PDFArray && filter.size() === 1) filter = filter.get(0);
      if (filter?.toString() === '/DCTDecode') {
        const clean = stripJpeg(obj.contents);
        const next = PDFRawStream.of(obj.dict, clean);
        ctx.assign(ref, next);
      }
    } else {
      cleanValue(obj);
    }
  }
  return out.save({ addDefaultPage: false, updateFieldAppearances: false });
}
