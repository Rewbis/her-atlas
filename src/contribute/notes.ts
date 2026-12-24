export interface Note { id: string; who: string; body: string; at: string }

export interface ReviewRow { id: string; decision: string; reason: string | null; created_at: string }
export interface CommentRow { id: string; author_id: string; body: string; created_at: string }

/** Review decisions and comments as one conversation, oldest first. */
export function toNotes(reviews: ReviewRow[], comments: CommentRow[], who: (authorId: string) => string): Note[] {
  return [
    ...reviews.filter((x) => x.reason).map((x) => ({
      id: x.id, who: x.decision === 'rejected' ? 'Reviewer (rejected)' : 'Reviewer (asked for changes)', body: x.reason!, at: x.created_at,
    })),
    ...comments.map((x) => ({ id: x.id, who: who(x.author_id), body: x.body, at: x.created_at })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}
