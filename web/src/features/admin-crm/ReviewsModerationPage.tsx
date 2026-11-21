import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ConfirmDialog,
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { TextAreaField } from '@/components/ui/primitives';
import { Stars } from '@/components/public/Stars';
import { post } from '@/lib/api/client';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import { FilterRow } from './shared';

interface ReviewRow {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  status: string;
  verifiedPurchase: boolean;
  rejectionReason: string | null;
  author: string;
  product: { slug: string; name: string } | null;
  lender: string | null;
  reply: string | null;
  replyStatus?: 'PENDING' | 'PUBLISHED' | null;
  helpfulCount?: number;
  createdAt: string;
}
interface QuestionRow {
  id: string;
  body: string;
  status: string;
  product: { slug: string; name: string };
  createdAt: string;
  answers: { id: string; body: string; status: string; by: string }[];
}

const key = { reviews: ['crm', 'reviews'] as const, questions: ['crm', 'questions'] as const };

function Reviews() {
  const qc = useQueryClient();
  const { values, set, page } = useUrlFilters({ status: 'PENDING' });
  const q = usePagedQuery<ReviewRow>(key.reviews, '/admin/reviews', {
    status: values.status || undefined,
    page,
    pageSize: 25,
  });
  const [reject, setReject] = useState<string | null>(null);
  const [reply, setReply] = useState<{ id: string; text: string } | null>(null);
  const done = (m: string) => {
    toast.success(m);
    void qc.invalidateQueries({ queryKey: key.reviews });
  };
  const approve = useMutation({
    mutationFn: (id: string) => post(`/admin/reviews/${id}/approve`),
    onSuccess: () => done('Review published'),
  });
  const rej = useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      post(`/admin/reviews/${v.id}/reject`, { reason: v.reason }),
    onSuccess: () => {
      setReject(null);
      done('Review rejected');
    },
  });
  const decideReply = useMutation({
    mutationFn: (v: { id: string; verb: 'approve' | 'reject' }) =>
      post(
        `/admin/reviews/${v.id}/reply/${v.verb}`,
        v.verb === 'reject' ? { reason: 'Reply not suitable for publication' } : undefined,
      ),
    onSuccess: (_d, v) =>
      done(v.verb === 'approve' ? 'Partner reply published' : 'Partner reply rejected'),
  });
  const rep = useMutation({
    mutationFn: (v: { id: string; text: string }) =>
      post(`/admin/reviews/${v.id}/reply`, { body: v.text }),
    onSuccess: () => {
      setReply(null);
      done('Reply saved');
    },
  });
  return (
    <>
      <FilterRow>
        <FilterSelect
          label="Status"
          all="Any"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={['PENDING', 'APPROVED', 'REJECTED']}
        />
      </FilterRow>
      <DataTable
        caption="Reviews"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(r) => r.id}
        columns={[
          { key: 'r', header: 'Rating', cell: (r) => <Stars value={r.rating} /> },
          { key: 'p', header: 'Product', cell: (r) => r.product?.name ?? r.lender ?? '-' },
          {
            key: 't',
            header: 'Review',
            className: 'max-w-md',
            cell: (r) => (
              <div>
                <p className="font-medium">{r.title}</p>
                <p className="text-xs">{r.body}</p>
                {r.rejectionReason && (
                  <p className="text-xs text-danger">Rejected: {r.rejectionReason}</p>
                )}
                {r.reply && (
                  <p className="text-xs text-muted">
                    {r.replyStatus === 'PENDING' ? 'Partner reply (awaiting moderation)' : 'Reply'}:{' '}
                    {r.reply}
                  </p>
                )}
                <p className="text-xs text-muted">
                  {r.author} · {formatDate(r.createdAt)}
                  {r.verifiedPurchase ? ' · verified' : ''}
                </p>
              </div>
            ),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'a',
            header: 'Actions',
            cell: (r) => (
              <Can perm="reviews:moderate">
                <div className="flex flex-wrap gap-1">
                  {r.status === 'PENDING' && (
                    <>
                      <Button
                        size="sm"
                        loading={approve.isPending && approve.variables === r.id}
                        onClick={() => approve.mutate(r.id)}
                      >
                        Approve<span className="sr-only"> review by {r.author}</span>
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => setReject(r.id)}>
                        Reject<span className="sr-only"> review by {r.author}</span>
                      </Button>
                    </>
                  )}
                  {r.status === 'APPROVED' && r.replyStatus === 'PENDING' && (
                    <>
                      <Button
                        size="sm"
                        onClick={() => decideReply.mutate({ id: r.id, verb: 'approve' })}
                      >
                        Approve reply<span className="sr-only"> to review by {r.author}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => decideReply.mutate({ id: r.id, verb: 'reject' })}
                      >
                        Reject reply<span className="sr-only"> to review by {r.author}</span>
                      </Button>
                    </>
                  )}
                  {r.status === 'APPROVED' && r.replyStatus !== 'PENDING' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setReply({ id: r.id, text: r.reply ?? '' })}
                    >
                      {r.reply ? 'Edit reply' : 'Reply'}
                    </Button>
                  )}
                </div>
              </Can>
            ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}
      <ConfirmDialog
        open={!!reject}
        onOpenChange={(o) => !o && setReject(null)}
        title="Reject this review?"
        danger
        confirmLabel="Reject"
        loading={rej.isPending}
        reason={{ label: 'Reason shown to the customer', min: 5, max: 300 }}
        onConfirm={(reason) => reject && reason && rej.mutate({ id: reject, reason })}
        body="The customer sees the reason and may submit a new review."
      />
      <Modal
        open={!!reply}
        onOpenChange={(o) => !o && setReply(null)}
        title="Reply on behalf of the provider"
      >
        {reply && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (reply.text.trim().length >= 5) rep.mutate(reply);
            }}
          >
            <TextAreaField
              label="Reply"
              required
              minLength={5}
              maxLength={1000}
              value={reply.text}
              onChange={(e) => setReply({ ...reply, text: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setReply(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={rep.isPending} disabled={reply.text.trim().length < 5}>
                Publish reply
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

function Questions() {
  const qc = useQueryClient();
  const { values, set, page } = useUrlFilters({ qstatus: 'PENDING' });
  const q = usePagedQuery<QuestionRow>(key.questions, '/admin/questions', {
    status: values.qstatus || undefined,
    page,
    pageSize: 25,
  });
  const [answer, setAnswer] = useState<{ id: string; text: string } | null>(null);
  const done = (m: string) => {
    toast.success(m);
    void qc.invalidateQueries({ queryKey: key.questions });
  };
  const mod = useMutation({
    mutationFn: (v: { kind: 'questions' | 'answers'; id: string; verb: 'approve' | 'reject' }) =>
      post(`/admin/${v.kind}/${v.id}/${v.verb}`),
    onSuccess: (_d, v) => done(v.verb === 'approve' ? 'Approved' : 'Rejected'),
  });
  const ans = useMutation({
    mutationFn: (v: { id: string; text: string }) =>
      post(`/admin/questions/${v.id}/answers`, { body: v.text }),
    onSuccess: () => {
      setAnswer(null);
      done('Answer published');
    },
  });
  return (
    <>
      <FilterRow>
        <FilterSelect
          label="Status"
          all="Any"
          value={values.qstatus}
          onChange={(v) => set({ qstatus: v })}
          options={['PENDING', 'APPROVED', 'REJECTED']}
        />
      </FilterRow>
      <DataTable
        caption="Product questions"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(r) => r.id}
        columns={[
          { key: 'p', header: 'Product', cell: (r) => r.product.name },
          {
            key: 'q',
            header: 'Question',
            className: 'max-w-md',
            cell: (r) => (
              <div>
                <p>{r.body}</p>
                <p className="text-xs text-muted">{formatDate(r.createdAt)}</p>
                {r.answers.map((a) => (
                  <p key={a.id} className="mt-1 text-xs">
                    <span className="font-semibold">
                      Answer ({a.by}, {a.status.toLowerCase()}):
                    </span>{' '}
                    {a.body}{' '}
                    {a.status === 'PENDING' && (
                      <Can perm="reviews:moderate">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => mod.mutate({ kind: 'answers', id: a.id, verb: 'approve' })}
                        >
                          Approve answer
                        </Button>
                      </Can>
                    )}
                  </p>
                ))}
              </div>
            ),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'a',
            header: 'Actions',
            cell: (r) => (
              <Can perm="reviews:moderate">
                <div className="flex flex-wrap gap-1">
                  {r.status === 'PENDING' && (
                    <>
                      <Button
                        size="sm"
                        onClick={() => mod.mutate({ kind: 'questions', id: r.id, verb: 'approve' })}
                      >
                        Approve<span className="sr-only"> question</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => mod.mutate({ kind: 'questions', id: r.id, verb: 'reject' })}
                      >
                        Reject<span className="sr-only"> question</span>
                      </Button>
                    </>
                  )}
                  {r.status === 'APPROVED' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setAnswer({ id: r.id, text: '' })}
                    >
                      Answer
                    </Button>
                  )}
                </div>
              </Can>
            ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}
      <Modal
        open={!!answer}
        onOpenChange={(o) => !o && setAnswer(null)}
        title="Answer this question"
      >
        {answer && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (answer.text.trim().length >= 5) ans.mutate(answer);
            }}
          >
            <TextAreaField
              label="Answer"
              required
              minLength={5}
              maxLength={1500}
              value={answer.text}
              onChange={(e) => setAnswer({ ...answer, text: e.target.value })}
              hint="Published immediately as 'Fincaploan team'. Do not quote rates that are not in the product data."
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setAnswer(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                loading={ans.isPending}
                disabled={answer.text.trim().length < 5}
              >
                Publish answer
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

export default function ReviewsModerationPage() {
  const [tab, setTab] = useState<'reviews' | 'questions'>('reviews');
  return (
    <>
      <PageHeader
        title="Reviews and Q&A"
        description="Nothing is public until approved. Ratings shown on the site are computed only from approved reviews of customers with a completed application."
      />
      <div role="tablist" className="mb-4 flex gap-2">
        {(['reviews', 'questions'] as const).map((x) => (
          <Button
            key={x}
            role="tab"
            aria-selected={tab === x}
            size="sm"
            variant={tab === x ? 'primary' : 'outline'}
            onClick={() => setTab(x)}
          >
            {x === 'reviews' ? 'Reviews' : 'Questions'}
          </Button>
        ))}
      </div>
      {tab === 'reviews' ? <Reviews /> : <Questions />}
    </>
  );
}
