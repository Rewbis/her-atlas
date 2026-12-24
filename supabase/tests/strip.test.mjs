// Metadata removal tests. Files are built here byte by byte, each carrying a
// recognisable secret in every place metadata usually hides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as pdfLib from 'pdf-lib';
import { RefusedFile, detectType, strip } from '../functions/_shared/strip.mjs';

const SECRET = 'SECRET-51.5074N';
const bytes = (...xs) => Buffer.concat(xs.map((x) => (typeof x === 'string' ? Buffer.from(x, 'latin1') : Buffer.from(x))));
const be32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const le32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const leaks = (b) => Buffer.from(b).includes(SECRET);
const clean = (b) => strip(new Uint8Array(b), async () => pdfLib);

const seg = (marker, data) => bytes([0xff, marker], [(data.length + 2) >> 8, (data.length + 2) & 255], data);
const exif = (orientation) => bytes('Exif\0\0', 'MM', [0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0], SECRET);
const SCAN = bytes([0xff, 0xda, 0, 4, 1, 2], [1, 2, 3, 0xff, 0, 4, 0xff, 0xd0, 5]);
const jpeg = (orientation = 6) => bytes(
  [0xff, 0xd8], seg(0xe0, bytes('JFIF\0', [1, 1, 0, 0, 1, 0, 1, 1, 1], SECRET)), seg(0xe1, exif(orientation)),
  seg(0xe1, bytes('http://ns.adobe.com/xap/1.0/\0', SECRET)), seg(0xed, bytes(SECRET)), seg(0xfe, bytes(SECRET)),
  seg(0xdb, bytes([0, 1, 2, 3])), seg(0xc0, bytes([8, 0, 1, 0, 1, 1])), SCAN, seg(0xc4, bytes([9])), SCAN,
  [0xff, 0xd9], SECRET,
);

test('JPEG: EXIF, XMP, comments, thumbnails and trailing data go; picture and rotation stay', async () => {
  const src = jpeg();
  assert.ok(leaks(src));
  const { type, bytes: out } = await clean(src);
  assert.equal(type, 'image/jpeg');
  assert.ok(!leaks(out));
  const o = Buffer.from(out);
  assert.equal(o.indexOf(SCAN) !== o.lastIndexOf(SCAN), true, 'both scans kept');
  assert.ok(o.includes(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])), 'rotation kept');
  assert.deepEqual([...o.subarray(-2)], [0xff, 0xd9]);
  assert.deepEqual(Buffer.from((await clean(out)).bytes), o, 'cleaning twice changes nothing');
});

test('PNG: text, EXIF and time chunks go', async () => {
  const chunk = (t, d) => bytes(be32(d.length), t, d, [0, 0, 0, 0]);
  const src = bytes([0x89], 'PNG\r\n\x1a\n', chunk('IHDR', bytes('0123456789abc')), chunk('tEXt', bytes(SECRET)),
    chunk('eXIf', bytes(SECRET)), chunk('zzZz', bytes(SECRET)), chunk('IDAT', bytes('pixels')), chunk('IEND', bytes('')), SECRET);
  const { type, bytes: out } = await clean(src);
  assert.equal(type, 'image/png');
  assert.ok(!leaks(out) && Buffer.from(out).includes('pixels'));
});

const riff = (form, ...chunks) => {
  const body = bytes(form, ...chunks.map(([id, d]) => bytes(id, le32(d.length), d, Buffer.alloc(d.length & 1))));
  return bytes('RIFF', le32(body.length), body);
};

test('WebP: EXIF and XMP go and their flags are cleared', async () => {
  const src = riff('WEBP', ['VP8X', bytes([0x1c, 0, 0, 0, 1, 0, 0, 1, 0, 0])], ['VP8 ', bytes('pixels!')], ['EXIF', bytes(SECRET)], ['XMP ', bytes(SECRET)]);
  const { type, bytes: out } = await clean(src);
  assert.equal(type, 'image/webp');
  assert.ok(!leaks(out) && Buffer.from(out).includes('pixels!'));
  assert.equal(out[20], 0x10);
  assert.equal(Buffer.from(out).readUInt32LE(4), out.length - 8);
});

test('WAV: only format and sound stay', async () => {
  const src = riff('WAVE', ['bext', bytes(SECRET)], ['fmt ', Buffer.alloc(16, 1)], ['LIST', bytes(SECRET)], ['data', bytes('soundsound')], ['id3 ', bytes(SECRET)]);
  const { type, bytes: out } = await clean(src);
  assert.equal(type, 'audio/wav');
  assert.ok(!leaks(out) && Buffer.from(out).includes('soundsound'));
});

test('MP3: tags before, between and after the sound go', async () => {
  const frame = Buffer.alloc(417, 7); // MPEG-1 Layer III, 128 kbps, 44.1 kHz
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  const id3 = bytes('ID3', [3, 0, 0, 0, 0, 0, SECRET.length], SECRET);
  const src = bytes(id3, frame, frame, frame, 'APETAGEX', SECRET, frame, frame, 'TAG', SECRET);
  const { type, bytes: out } = await clean(src);
  assert.equal(type, 'audio/mpeg');
  assert.ok(!leaks(out));
  assert.deepEqual(Buffer.from(out), bytes(frame, frame, frame, frame, frame));
});

const box = (t, ...d) => { const body = bytes(...d); return bytes(be32(body.length + 8), t, body); };
const m4a = (handler = 'soun') => bytes(
  box('ftyp', 'M4A \0\0\0\0'),
  box('moov',
    box('mvhd', [0, 0, 0, 0], [9, 9, 9, 9, 9, 9, 9, 9], Buffer.alloc(88, 1)),
    box('trak', box('tkhd', [0, 0, 0, 7], [9, 9, 9, 9, 9, 9, 9, 9], Buffer.alloc(72, 1)),
      box('mdia', box('mdhd', [0, 0, 0, 0], [9, 9, 9, 9, 9, 9, 9, 9], Buffer.alloc(12, 1)),
        box('hdlr', [0, 0, 0, 0, 0, 0, 0, 0], handler, Buffer.alloc(12), SECRET),
        box('minf', box('stbl', box('stco', 'offsets')))),
      box('udta', SECRET)),
    box('udta', box('\xa9xyz', SECRET)), box('meta', SECRET)),
  box('uuid', SECRET), box('mdat', 'soundsound'), box('free', SECRET));

test('M4A: location, tags, dates and device names go; sound does not move', async () => {
  const src = m4a();
  const { type, bytes: out } = await clean(src);
  const o = Buffer.from(out);
  assert.equal(type, 'audio/mp4');
  assert.ok(!leaks(o));
  assert.ok(!o.includes(Buffer.from([9, 9, 9, 9])), 'dates cleared');
  assert.equal(o.length, src.length);
  assert.equal(o.indexOf('soundsound'), src.indexOf('soundsound'));
  assert.ok(o.includes('offsets'));
});

test('M4A holding video or extra data tracks is refused', async () => {
  await assert.rejects(clean(m4a('vide')), RefusedFile);
  await assert.rejects(clean(m4a('meta')), RefusedFile);
});

test('PDF: author, dates, attachments and photo EXIF go; the page stays', async () => {
  const doc = await pdfLib.PDFDocument.create();
  doc.setAuthor(SECRET); doc.setTitle(SECRET); doc.setProducer(SECRET);
  const page = doc.addPage([200, 200]);
  page.drawText('consent');
  await doc.attach(bytes(SECRET), 'x.txt', { description: SECRET });
  const img = doc.context.register(pdfLib.PDFRawStream.of(
    doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'DCTDecode' }), new Uint8Array(jpeg(1))));
  page.node.newXObject('Im', img);
  page.node.set(pdfLib.PDFName.of('PieceInfo'), doc.context.obj({ App: pdfLib.PDFString.of(SECRET) }));
  const src = await doc.save({ useObjectStreams: false });
  assert.ok(leaks(src));
  const { type, bytes: out } = await clean(src);
  assert.equal(type, 'application/pdf');
  const back = await pdfLib.PDFDocument.load(out, { updateMetadata: false });
  assert.equal(back.getPageCount(), 1);
  assert.equal(back.getAuthor(), undefined);
  assert.equal(back.getCreationDate(), undefined);
  const plain = await back.save({ useObjectStreams: false });
  assert.ok(!leaks(plain) && !Buffer.from(plain).includes('EmbeddedFile'));
  assert.ok(Buffer.from(plain).includes('DCTDecode'));
});

test('the type comes from the bytes; unknown or damaged files are refused', async () => {
  assert.equal(detectType(new Uint8Array(jpeg())), 'image/jpeg');
  for (const bad of [bytes('<html><script>alert(1)</script>'), bytes('MZ', Buffer.alloc(40)), jpeg().subarray(0, 60), bytes('%PDF-1.7 nonsense'), Buffer.alloc(3)]) {
    await assert.rejects(clean(bad), RefusedFile);
  }
});

test('a 50 MB file is cleaned well inside the server time limit', async () => {
  const frame = Buffer.alloc(417, 7);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  const big = new Uint8Array(Buffer.alloc(417 * 125_000, frame));
  const t = process.cpuUsage();
  await clean(big);
  const { user, system } = process.cpuUsage(t);
  assert.ok(user + system < 1_000_000, `used ${(user + system) / 1000} ms of CPU`);
});
