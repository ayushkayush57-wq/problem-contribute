import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { MessageSquareText } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/feedback';
import { Stars } from '@/components/public/Stars';
import { formatDate } from '@/lib/formatting';
import { cx, createReview, getEligibleReviews, getMyReviews } from '../api-cx';
import { ListSkeleton, Page } from './common';

const TONE = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger' } as const;
const LABEL = {
  PENDING: 'Awaiting review',
  APPROVED: 'Published',
  REJECTED: 'Not published',
} as const;

function ReviewForm({
  options,
  initial,
}: {
  options: { slug: string; name: string }[];
  initial?: string;
}) {
  const qc = useQueryClient();
  const [slug, setSlug] = useState(initial ?? options[0]?.slug ?? '');
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  const m = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      createReview({
        productSlug: slug,
        rating,
        title: title.trim() || undefined,
        body: body.trim(),
      }),
    onSuccess: () => {
      toast.success('Thank you. Your review will appear once it has been checked.');
      setRating(0);
      setTitle('');
      setBody('');
      setErr('');
      void qc.invalidateQueries({ queryKey: cx.reviews });
      void qc.invalidateQueries({ queryKey: cx.reviewable });
      void qc.invalidateQueries({ queryKey: cx.tasks });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Could not submit your review'),
  });
  const valid = !!slug && rating >= 1 && body.trim().length >= 20;
  return (
    <Card className="p-5">
      <h2 className="font-bold text-ink">Write a review</h2>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) m.mutate();
        }}
        noValidate
      >
        <SelectField
          label="Product"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          options={options.map((o) => ({ value: o.slug, label: o.name }))}
        />
        <fieldset>
          <legend className="text-sm font-medium text-ink">Your rating</legend>
          <div className="mt-1 flex gap-3" role="radiogroup" aria-label="Rating out of 5">
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className="flex items-center gap-1 text-sm">
                <input
                  type="radio"
                  name="rating"
                  className="size-4"
                  checked={rating === n}
                  onChange={() => setRating(n)}
                />
                {n}
                <span className="sr-only"> out of 5</span>
              </label>
            ))}
          </div>
        </fieldset>
        <TextField
          label="Headline (optional)"
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <TextAreaField
          label="Your experience"
          required
          minLength={20}
          maxLength={2000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          hint="At least 20 characters. No links, phone numbers or email addresses."
          error={body && body.trim().length < 20 ? 'Please write a little more.' : undefined}
        />
        {err && (
          <p role="alert" className="text-sm text-danger">
            {err}
          </p>
        )}
        <Button type="submit" loading={m.isPending} disabled={!valid}>
          Submit review
        </Button>
        <p className="text-xs text-muted">
          Reviews are checked before they are published. They are shown with the label “verified
          customer” because you have a completed application.
        </p>
      </form>
    </Card>
  );
}

export default function Reviews() {
  const [sp] = useSearchParams();
  const mine = useQuery({ queryKey: cx.reviews, queryFn: getMyReviews });
  const eligible = useQuery({ queryKey: cx.reviewable, queryFn: getEligibleReviews });
  const preferred = eligible.data?.find((e) => e.applicationId === sp.get('application'))?.product
    .slug;
  return (
    <Page
      title="My reviews"
      description="Share your experience. Only customers with a completed application can review a product."
    >
      <div className="space-y-5">
        {eligible.isLoading ? (
          <ListSkeleton rows={1} />
        ) : eligible.isError ? (
          <ErrorState compact error={eligible.error} onRetry={() => void eligible.refetch()} />
        ) : eligible.data?.length ? (
          <ReviewForm
            key={preferred ?? 'none'}
            options={eligible.data.map((e) => e.product)}
            initial={preferred}
          />
        ) : (
          <Card className="p-4 text-sm text-muted">
            You have no completed applications waiting for a review.
          </Card>
        )}
        <section aria-labelledby="my-rev">
          <h2 id="my-rev" className="mb-2 text-base font-bold text-ink">
            Your reviews
          </h2>
          {mine.isLoading ? (
            <ListSkeleton rows={2} />
          ) : mine.isError ? (
            <ErrorState error={mine.error} onRetry={() => void mine.refetch()} />
          ) : !mine.data?.length ? (
            <EmptyState
              icon={<MessageSquareText className="size-8 text-brand" />}
              title="No reviews yet"
              body="Your published and pending reviews will be listed here."
            />
          ) : (
            <ul className="space-y-3">
              {mine.data.map((r) => (
                <li key={r.id}>
                  <Card className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {r.product?.name ?? 'Lender review'}
                      </span>
                      <Badge tone={TONE[r.status]}>{LABEL[r.status]}</Badge>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <Stars value={r.rating} />
                      <span className="text-xs text-muted">{formatDate(r.createdAt)}</span>
                    </div>
                    {r.title && <p className="mt-1 text-sm font-medium">{r.title}</p>}
                    {r.body && <p className="text-sm">{r.body}</p>}
                    {r.rejectionReason && (
                      <p role="note" className="mt-2 rounded bg-red-50 p-2 text-xs text-danger">
                        <span className="font-semibold">Why it was not published: </span>
                        {r.rejectionReason}. You can submit a new review.
                      </p>
                    )}
                    {r.reply && (
                      <p className="mt-2 rounded bg-surface-blue p-2 text-sm">
                        <span className="font-semibold">Reply from the provider: </span>
                        {r.reply.body}
                      </p>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Page>
  );
}
