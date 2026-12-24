import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailSender, message } from '../functions/_shared/email.mjs';

test('email is off unless a known service is fully configured', () => {
  const env = (o) => (k) => o[k];
  assert.equal(emailSender(env({})), null);
  assert.equal(emailSender(env({ EMAIL_PROVIDER: 'resend' })), null);
  assert.equal(emailSender(env({ EMAIL_PROVIDER: 'other', RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b.test' })), null);
  assert.equal(typeof emailSender(env({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b.test' })), 'function');
});

test('the Resend request carries the message, and a refusal is an error', async (t) => {
  const send = emailSender((k) => ({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b.test' })[k]);
  let status = 200;
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status }));
  await send({ to: 'c@d.test', subject: 's', text: 't', idempotencyKey: 'i' });
  const [url, req] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.deepEqual(JSON.parse(req.body), { from: 'a@b.test', to: 'c@d.test', subject: 's', text: 't' });
  assert.equal(req.headers['Idempotency-Key'], 'i');
  status = 403;
  await assert.rejects(send({ to: 'c@d.test', subject: 's', text: 't', idempotencyKey: 'i' }), /403/);
});

test('messages never mention testimonies, consent or the kind of submission', () => {
  for (const e of ['submitted', 'changes_requested', 'rejected', 'approved', 'published', 'withdrawn']) {
    const m = message(e, 'https://x.test');
    assert.doesNotMatch(m.subject + m.text, /testimon|consent|violence|survivor|country/i);
    assert.match(m.text, /https:\/\/x\.test/);
  }
  assert.throws(() => message('draft'));
});
