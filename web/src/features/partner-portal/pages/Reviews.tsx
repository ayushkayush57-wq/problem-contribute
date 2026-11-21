import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, TextAreaField } from '@/components/ui/primitives';
import { Pagination } from '@/components/admin/kit';
import { Stars } from '@/components/public/Stars';
import { formatDate } from '@/lib/formatting';
import {
  answerQuestion,
  fetchMe,
  fetchPartnerQuestions,
  fetchPartnerReviews,
  qk,
  replyToReview,
  type PartnerQuestion,
  type PartnerReview,
} from '../api-reviews';
import { PHeader, QView } from '../ui';

const MIN = 10;

function ReplyForm({
  label,
  canWrite,
  pending,
  onSend,
  error,
}: {
  label: string;
  canWrite: boolean;
  pending: boolean;
  onSend: (body: string) => void;
  error?: string;
}) {
  const [body, setBody] = useState('');
  if (!canWrite)
    return <p className="mt-2 text-xs text-muted">Your role is read-only, so you cannot reply.</p>;
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim().length >= MIN && !pending) onSend(body.trim());
      }}
    >
      <TextAreaField
        label={label}
        value={body}
        maxLength={1000}
        minLength={MIN}
        onChange={(e) => setBody(e.target.value)}
        hint={`${MIN} to 1000 characters. No links, phone numbers or e-mail addresses. It is checked by Fincaploan before it is published, and you can reply only once.`}
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" loading={pending} disabled={body.trim().length < MIN}>
        Submit for review
      </Button>
    </form>
  );
}

const ReplyState = ({ status }: { status: 'PENDING' | 'PUBLISHED' }) =>
  status === 'PENDING' ? (
    <Badge tone="warning">Awaiting moderation</Badge>
  ) : (
    <Badge tone="success">Published</Badge>
  );

function ReviewRow({ r, canWrite }: { r: PartnerReview; canWrite: boolean }) {
  const qc = useQueryClient();
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (body: string) => replyToReview(r.id, body),
    onSuccess: () => {
      toast.success('Reply submitted. It will appear once checked.');
      void qc.invalidateQueries({ queryKey: ['partner', 'reviews'] });
    },
  });
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-2">
        <Stars value={r.rating} />
        {r.title && <span className="font-semibold text-navy">{r.title}</span>}
        <span className="text-xs text-muted">
          {r.product?.name ?? 'Provider review'} · {r.helpfulCount} found helpful
        </span>
      </div>
      {r.body && <p className="mt-1 text-sm">{r.body}</p>}
      <p className="mt-1 text-xs text-muted">
        {r.author} · {formatDate(r.createdAt)}
      </p>
      {r.reply ? (
        <div className="mt-2 rounded-lg bg-surface-blue p-3 text-sm">
          <p className="mb-1 flex items-center gap-2 font-semibold text-navy">
            Your reply <ReplyState status={r.reply.status} />
          </p>
          {r.reply.body}
        </div>
      ) : (
        <ReplyForm
          label="Reply on behalf of your organisation"
          canWrite={canWrite}
          pending={m.isPending}
          onSend={(b) => m.mutate(b)}
          error={m.error instanceof Error ? m.error.message : undefined}
        />
      )}
    </li>
  );
}

function QuestionRow({ q, canWrite }: { q: PartnerQuestion; canWrite: boolean }) {
  const qc = useQueryClient();
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (body: string) => answerQuestion(q.id, body),
    onSuccess: () => {
      toast.success('Answer submitted. It will appear once checked.');
      void qc.invalidateQueries({ queryKey: ['partner', 'questions'] });
    },
  });
  return (
    <li className="py-4">
      <p className="font-semibold text-navy">Q: {q.body}</p>
      <p className="text-xs text-muted">
        {q.product.name} · {formatDate(q.createdAt)}
      </p>
      {q.answers.map((a) => (
        <p key={a.id} className="mt-2 rounded-lg bg-surface-blue p-3 text-sm">
          <span className="mb-1 flex items-center gap-2 font-semibold text-navy">
            {a.by === 'PARTNER' ? 'Your answer' : 'Fincaploan team'}
            {a.status === 'PENDING' ? (
              <Badge tone="warning">Awaiting moderation</Badge>
            ) : a.status === 'REJECTED' ? (
              <Badge tone="danger">Not published</Badge>
            ) : (
              <Badge tone="success">Published</Badge>
            )}
          </span>
          {a.body}
        </p>
      ))}
      {!q.answered && (
        <ReplyForm
          label="Answer this question"
          canWrite={canWrite}
          pending={m.isPending}
          onSend={(b) => m.mutate(b)}
          error={m.error instanceof Error ? m.error.message : undefined}
        />
      )}
    </li>
  );
}

export default function PartnerReviews() {
  const [tab, setTab] = useState<'reviews' | 'questions'>('reviews');
  const [pg, setPg] = useState(1);
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const canWrite = !!me.data && me.data.role !== 'VIEWER';
  const reviews = useQuery({
    queryKey: ['partner', 'reviews', pg],
    queryFn: () => fetchPartnerReviews(pg),
    enabled: tab === 'reviews',
  });
  const questions = useQuery({
    queryKey: ['partner', 'questions', pg],
    queryFn: () => fetchPartnerQuestions(pg),
    enabled: tab === 'questions',
  });
  const active = tab === 'reviews' ? reviews : questions;
  return (
    <>
      <PHeader
        title="Reviews and questions"
        description="Reply to published customer reviews and answer questions about your products. Your replies are shown publicly as 'Reply from' your organisation, after a Fincaploan moderator has approved them."
      />
      <div role="tablist" aria-label="Reviews or questions" className="mb-4 flex gap-2">
        {(['reviews', 'questions'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => {
              setTab(t);
              setPg(1);
            }}
            className={`min-h-11 rounded-full px-5 py-2 text-sm font-semibold transition-all ${tab === t ? 'bg-grad-brand text-white shadow-[var(--shadow-glow)]' : 'border border-line bg-surface text-ink hover:bg-surface-blue'}`}
          >
            {t === 'reviews' ? 'Reviews' : 'Questions'}
          </button>
        ))}
      </div>
      <QView q={active}>
        <Card className="p-5">
          {tab === 'reviews' ? (
            reviews.data && reviews.data.items.length ? (
              <ul className="divide-y divide-line">
                {reviews.data.items.map((r) => (
                  <ReviewRow key={r.id} r={r} canWrite={canWrite} />
                ))}
              </ul>
            ) : (
              <EmptyState
                title="No published reviews yet"
                body="Reviews of your products appear here once customers with a completed application have written them and they have been approved."
              />
            )
          ) : questions.data && questions.data.items.length ? (
            <ul className="divide-y divide-line">
              {questions.data.items.map((x) => (
                <QuestionRow key={x.id} q={x} canWrite={canWrite} />
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No questions yet"
              body="Published customer questions about your products appear here."
            />
          )}
        </Card>
        {active.data && active.data.total > active.data.pageSize && (
          <Pagination
            page={pg}
            pageSize={active.data.pageSize}
            total={active.data.total}
            onPage={setPg}
          />
        )}
      </QView>
    </>
  );
}
