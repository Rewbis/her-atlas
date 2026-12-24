import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** Null when the site was built without Supabase settings. */
export const supabase = url && key ? createClient(url, key) : null;
export const db = supabase!; // only used after ContributeApp has checked `supabase`

export type Kind = 'testimony' | 'notable_woman' | 'indicator_correction';
export type Status = 'draft' | 'submitted' | 'changes_requested' | 'rejected' | 'approved' | 'published' | 'withdrawn';

export const KIND_LABEL: Record<Kind, string> = {
  testimony: 'Testimony',
  notable_woman: 'Notable woman',
  indicator_correction: 'Correction to a figure',
};
export const STATUS_LABEL: Record<Status, string> = {
  draft: 'Draft',
  submitted: 'Waiting for review',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  approved: 'Approved, not yet published',
  published: 'Published',
  withdrawn: 'Withdrawn',
};

export interface Profile {
  id: string;
  email: string;
  role: 'contributor' | 'approver';
  status: 'active' | 'suspended' | 'removed';
  display_name: string | null;
  country_scope: string[] | null;
}

export interface Submission {
  id: string;
  kind: Kind;
  status: Status;
  author_id: string;
  iso3: string;
  target_ref: string | null;
  publish_after: string | null;
  updated_at: string;
  submitted_at?: string | null;
}

interface DbError { code?: string; message: string }

/** Turn a database error into something a contributor can act on. */
export function explain(e: DbError): string {
  if (e.code === '42501') return 'You don’t have permission to do that, or this item can no longer be changed.';
  // Raised by our own workflow functions, already written for people.
  if (e.code === 'P0002' || e.code === '22023') return e.message;
  if (e.code === '23514') {
    return /violates check constraint/.test(e.message)
      ? 'Some details are not in the expected format. Check the fields and try again.'
      : e.message;
  }
  if (/fetch/i.test(e.message)) return 'Could not reach the server. Check your connection and try again.';
  return 'Something went wrong. Try again.';
}

/** Throw a readable error if a Supabase call failed, otherwise return its data. */
export function must<T>(r: { data: T; error: DbError | null }): T {
  if (r.error) throw new Error(explain(r.error));
  return r.data;
}

/** Call a server function, surfacing the message it returns. */
export async function callServer(name: 'invite' | 'uploads' | 'notify' | 'media', body: object): Promise<unknown> {
  const { data, error } = await db.functions.invoke(name, { body });
  if (!error) return data;
  const res: unknown = (error as { context?: unknown }).context;
  const detail = res instanceof Response ? ((await res.json().catch(() => null)) as { error?: string } | null) : null;
  throw new Error(detail?.error ?? 'Could not reach the server. Check your connection and try again.');
}

/**
 * Send any queued notification emails. Never blocks or fails the action that
 * caused them: whatever isn't sent now goes out with the next call.
 */
export async function sendNotifications(): Promise<boolean | null> {
  try { return ((await callServer('notify', {})) as { configured?: boolean }).configured ?? null; } catch { return null; }
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
export const contributeUrl = () => `${location.origin}${location.pathname}`;
export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
