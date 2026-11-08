import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BadgeCheck, MessageCircleQuestion, ThumbsUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { TextAreaField } from '@/components/ui/primitives';
import { RatingSummary, Stars, type RatingSummaryData } from '@/components/public/Stars';
import { del, get, page, post } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate } from '@/lib/formatting';

export interface PublicReview { id: string; rating: number; title: string | null; body: string | null; verifiedPurchase: boolean; author: string; createdAt: string; helpfulCount?: number; reply: { body: string; at: string; by?: string | null } | null }
export interface ReviewsPayload { summary: RatingSummaryData; items: PublicReview[] }
export interface PublicQuestion { id: string; body: string; createdAt: string; answers: { id: string; body: string; by: string; byName?: string | null; at: string }[] }

export const rq = {
  reviews: (slug: string, size: number, sort: ReviewSort = 'recent') => ['public', 'reviews', slug, size, sort] as const,
  voted: (ids: string) => ['public', 'reviews', 'voted', ids] as const,
  questions: (slug: string) => ['public', 'questions', slug] as const,
};
export type ReviewSort = 'recent' | 'helpful' | 'highest' | 'lowest';
export const REVIEW_SORTS: { value: ReviewSort; label: string }[] = [{ value: 'recent', label: 'Most recent' }, { value: 'helpful', label: 'Most helpful' }, { value: 'highest', label: 'Highest rating' }, { value: 'lowest', label: 'Lowest rating' }];
export const getReviews = (slug: string, pageSize: number, sort: ReviewSort = 'recent') => get<ReviewsPayload>(`/products/${encodeURIComponent(slug)}/reviews`, { pageSize, sort });
export const getVoted = (ids: string[]) => get<string[]>('/me/reviews/helpful-votes', { ids: ids.join(',') });
export const setHelpful = (id: string, on: boolean) => (on ? post<{ helpfulCount: number; voted: boolean }>(`/me/reviews/${encodeURIComponent(id)}/helpful`) : del<{ helpfulCount: number; voted: boolean }>(`/me/reviews/${encodeURIComponent(id)}/helpful`));
export const getQuestions = (slug: string) => page<PublicQuestion>(`/products/${encodeURIComponent(slug)}/questions`, { pageSize: 20 });

/** Product + aggregateRating JSON-LD, emitted ONLY when at least 5 approved real reviews exist. Never fabricated. */
export function aggregateRatingLd(name: string, summary: RatingSummaryData | undefined): Record<string, unknown> | null {
  if (!summary || !summary.aggregateRatingEligible || summary.average === null || summary.count < 5) return null;
  return {
    '@context': 'https://schema.org', '@type': 'FinancialProduct', name,
    aggregateRating: { '@type': 'AggregateRating', ratingValue: summary.average, reviewCount: summary.count, bestRating: 5, worstRating: 1 },
  };
}

function HelpfulButton({ review, voted, canVote }: { review: PublicReview; voted: boolean; canVote: boolean }) {
  const qc = useQueryClient();
  const m = useMutation({
    meta: { silent: true }, mutationFn: (on: boolean) => setHelpful(review.id, on),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['public', 'reviews'] }); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save your vote'),
  });
  const n = review.helpfulCount ?? 0;
  if (!canVote) return n > 0 ? <p className="text-xs text-muted">{n} {n === 1 ? 'person' : 'people'} found this helpful</p> : null;
  return (
    <Button type="button" size="sm" variant={voted ? 'primary' : 'outline'} aria-pressed={voted} loading={m.isPending} onClick={() => m.mutate(!voted)}>
      <ThumbsUp className="size-4" aria-hidden />Helpful<span aria-hidden> ({n})</span><span className="sr-only">{voted ? `, you marked this helpful. ${n} in total. Press to remove` : `. ${n} found this helpful`}</span>
    </Button>
  );
}

export function ReviewsSection({ slug }: { slug: string }) {
  const { principal } = useAuth();
  const customer = principal?.type === 'CUSTOMER';
  const [size, setSize] = useState(5);
  const [sort, setSort] = useState<ReviewSort>('recent');
  const q = useQuery({ queryKey: rq.reviews(slug, size, sort), queryFn: () => getReviews(slug, size, sort), placeholderData: (p) => p });
  const ids = (q.data?.items ?? []).map((r) => r.id);
  const voted = useQuery({ queryKey: rq.voted(ids.join(',')), queryFn: () => getVoted(ids), enabled: customer && ids.length > 0 });
  const votedSet = new Set(voted.data ?? []);
  return (
    <section aria-labelledby="reviews-h" className="rounded-2xl border border-line bg-surface p-6 shadow-card">
      <h2 id="reviews-h" className="mb-4 text-xl font-bold">Customer reviews</h2>
      {q.isLoading ? <p className="text-sm text-muted" role="status">Loading reviews...</p> : q.isError ? <p className="text-sm text-muted">Reviews are unavailable right now.</p> : q.data && (
        <>
          <RatingSummary summary={q.data.summary} />
          {q.data.summary.count > 1 && (
            <div className="mt-4 flex items-center gap-2 text-sm">
              <label htmlFor="review-sort" className="font-medium">Sort reviews</label>
              <select id="review-sort" className="rounded-lg border border-line bg-surface px-2 py-1.5" value={sort} onChange={(e) => setSort(e.target.value as ReviewSort)}>
                {REVIEW_SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>)}
          {q.data.items.length > 0 && (
            <ul className="mt-5 divide-y divide-line">{q.data.items.map((r) => (
              <li key={r.id} className="py-4">
                <div className="flex flex-wrap items-center gap-2"><Stars value={r.rating} />{r.title && <span className="font-semibold text-navy">{r.title}</span>}</div>
                {r.body && <p className="mt-1 text-sm">{r.body}</p>}
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">{r.author} · {formatDate(r.createdAt)}{r.verifiedPurchase && <span className="inline-flex items-center gap-1 text-success"><BadgeCheck className="size-3.5" aria-hidden />Verified customer</span>}</p>
                {r.reply && <p className="mt-2 rounded-lg bg-surface-blue p-3 text-sm"><span className="font-semibold text-navy">Reply from {r.reply.by ?? 'the provider'}: </span>{r.reply.body}</p>}
                <div className="mt-2"><HelpfulButton review={r} voted={votedSet.has(r.id)} canVote={customer} /></div>
              </li>))}</ul>)}
          {q.data.items.length < q.data.summary.count && size < 50 && <Button className="mt-3" variant="outline" size="sm" onClick={() => setSize(size + 10)}>Show more reviews</Button>}
          <p className="mt-4 text-xs text-muted">Reviews come only from customers with a completed application and are checked before publication. Ratings shown are calculated from these reviews alone. Provider replies are checked before they are shown.</p>
        </>)}
    </section>
  );
}

export function QaSection({ slug }: { slug: string }) {
  const { principal } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: rq.questions(slug), queryFn: () => getQuestions(slug) });
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  const ask = useMutation({
    meta: { silent: true }, mutationFn: () => post(`/products/${encodeURIComponent(slug)}/questions`, { body: body.trim() }),
    onSuccess: () => { toast.success('Thanks. Your question will appear once it has been checked.'); setBody(''); setErr(''); void qc.invalidateQueries({ queryKey: rq.questions(slug) }); },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Could not send your question'),
  });
  const customer = principal?.type === 'CUSTOMER';
  return (
    <section aria-labelledby="qa-h" className="rounded-2xl border border-line bg-surface p-6 shadow-card">
      <h2 id="qa-h" className="mb-4 flex items-center gap-2 text-xl font-bold"><MessageCircleQuestion className="size-5 text-brand" aria-hidden />Questions and answers</h2>
      {q.isLoading ? <p className="text-sm text-muted" role="status">Loading questions...</p> : q.isError ? <p className="text-sm text-muted">Questions are unavailable right now.</p>
        : !q.data?.items.length ? <p className="text-sm text-muted">No questions yet. Be the first to ask.</p>
        : <ul className="space-y-4">{q.data.items.map((x) => (
          <li key={x.id}>
            <p className="font-semibold text-navy">Q: {x.body}</p>
            {x.answers.length ? x.answers.map((a) => <p key={a.id} className="mt-1 text-sm"><span className="font-medium">A ({a.byName ? `Reply from ${a.byName}` : a.by}):</span> {a.body}</p>) : <p className="mt-1 text-xs text-muted">Not answered yet.</p>}
          </li>))}</ul>}
      <div className="mt-5 border-t border-line pt-4">
        {customer ? (
          <form onSubmit={(e) => { e.preventDefault(); if (body.trim().length >= 10) ask.mutate(); }} className="space-y-2">
            <TextAreaField label="Ask a question" minLength={10} maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} hint="10 to 500 characters. Please do not share personal details." />
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
            <Button type="submit" size="sm" loading={ask.isPending} disabled={body.trim().length < 10}>Submit question</Button>
          </form>
        ) : <p className="text-sm">To ask a question, <Link className="font-semibold text-brand hover:underline" to={`/login?next=${encodeURIComponent(`/products/${slug}`)}`}>sign in with your mobile number</Link>.</p>}
      </div>
    </section>
  );
}
