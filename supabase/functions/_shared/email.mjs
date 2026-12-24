// Sends one plain-text email through whichever service is configured. To use a
// different service, add it to PROVIDERS and set EMAIL_PROVIDER.

const PROVIDERS = {
  // https://resend.com/docs/api-reference/emails/send-email (checked 2026-12-24)
  resend(env) {
    const key = env('RESEND_API_KEY');
    const from = env('EMAIL_FROM');
    if (!key || !from) return null;
    return async ({ to, subject, text, idempotencyKey }) => {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ from, to, subject, text }),
      });
      await res.body?.cancel();
      if (!res.ok) throw new Error(`email service answered ${res.status}`);
    };
  },
};

/** The configured sender, or null when email isn't set up. */
export function emailSender(env) {
  return PROVIDERS[env('EMAIL_PROVIDER') ?? '']?.(env) ?? null;
}

const LINES = {
  submitted: 'Something new is waiting for review.',
  changes_requested: 'A reviewer has asked for changes to something you submitted.',
  rejected: 'A decision has been made on something you submitted.',
  approved: 'Something you submitted has been approved. It is not public yet.',
  published: 'Something you submitted has been published.',
  withdrawn: 'A submission has been withdrawn.',
};

/**
 * The message for a workflow change. It never says what the submission is, who
 * or where it is about: email can be read by others in a contributor's home.
 */
export function message(event, link) {
  const line = LINES[event];
  if (!line) throw new Error('unknown event');
  return {
    subject: event === 'submitted' ? 'Her Atlas: ready for review' : 'Her Atlas: an update',
    text: `${line}\n\nSign in to see the details${link ? `:\n${link}` : '.'}\n\nThis message leaves out the details on purpose.\n`,
  };
}
