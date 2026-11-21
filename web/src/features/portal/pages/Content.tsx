import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  EmptyState,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/ui/primitives';
import { StatusBadge } from '@/components/admin/kit';
import { formatDate } from '@/lib/formatting';
import { contentSchema, publishedUrlSchema } from '../schemas';
import { fetchCampaigns, qk, setPublishedUrl, submitContent } from '../api';
import type { ContentSubmission } from '../types';
import { PortalHeader, QueryView } from '../ui';

type V = {
  participationId: string;
  kind: 'POST' | 'REEL' | 'VIDEO' | 'ARTICLE' | 'STORY' | 'OTHER';
  contentRef: string;
  disclosureIncluded: boolean;
};
const KINDS = ['POST', 'REEL', 'VIDEO', 'ARTICLE', 'STORY', 'OTHER'].map((k) => ({
  value: k,
  label: k.charAt(0) + k.slice(1).toLowerCase(),
}));

function PublishedUrl({ s }: { s: ContentSubmission }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ url: string }>({ resolver: zodResolver(publishedUrlSchema) });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: { url: string }) => setPublishedUrl(s.id, v.url),
    onSuccess: (row) => {
      toast.success('Published URL saved');
      qc.setQueryData<ContentSubmission[]>(qk.sessionContent, (old) =>
        (old ?? []).map((x) => (x.id === row.id ? row : x)),
      );
      setOpen(false);
    },
  });
  if (s.publishedUrl)
    return (
      <a
        className="break-all text-sm text-brand hover:underline"
        href={s.publishedUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        {s.publishedUrl}
      </a>
    );
  if (!open)
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Add published URL
      </Button>
    );
  return (
    <form onSubmit={handleSubmit((v) => m.mutate(v))} className="space-y-2" noValidate>
      <TextField
        label="Published URL (https)"
        type="url"
        error={errors.url?.message}
        {...register('url')}
      />
      {m.isError && (
        <p role="alert" className="text-xs text-danger">
          {m.error.message} A URL can only be added once the submission has been approved.
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={m.isPending}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function Content() {
  const qc = useQueryClient();
  const campaigns = useQuery({ queryKey: qk.campaigns, queryFn: fetchCampaigns });
  // No list endpoint exists: submissions made in this browser session are kept in the query cache only.
  const session = useQuery<ContentSubmission[]>({
    queryKey: qk.sessionContent,
    queryFn: () => [],
    initialData: [],
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const approved = (campaigns.data ?? []).filter((c) => c.myParticipation?.status === 'APPROVED');
  const nameOf = (pid: string) =>
    approved.find((c) => c.myParticipation?.id === pid)?.name ?? 'Campaign';
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<V>({
    resolver: zodResolver(contentSchema) as never,
    defaultValues: { participationId: '', kind: 'POST', contentRef: '', disclosureIncluded: false },
  });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: V) =>
      submitContent(v.participationId, {
        kind: v.kind,
        contentRef: v.contentRef.trim(),
        disclosureIncluded: true,
      }),
    onSuccess: (row) => {
      toast.success('Submitted for review');
      qc.setQueryData<ContentSubmission[]>(qk.sessionContent, (old) => [row, ...(old ?? [])]);
      reset({
        participationId: row.participantId,
        kind: 'POST',
        contentRef: '',
        disclosureIncluded: false,
      });
    },
  });
  return (
    <>
      <PortalHeader
        title="Content submissions"
        description="Submit content for review before you promote. Required for campaigns that need content approval."
      />
      <Card className="mb-6 p-4 text-sm text-ink" role="note">
        There is no way to list past submissions yet, so this page only shows what you submit during
        this session. Review outcomes are communicated by our team; ask support if you are waiting
        on one.
      </Card>
      <QueryView q={campaigns}>
        {approved.length === 0 ? (
          <EmptyState
            title="No approved campaigns"
            body="You can submit content only for campaigns where you are approved."
          />
        ) : (
          <Card className="mb-6 p-5 sm:p-6">
            <form
              onSubmit={handleSubmit((v) => m.mutate(v))}
              className="grid grid-cols-1 gap-4 sm:grid-cols-2"
              noValidate
            >
              <SelectField
                label="Campaign"
                required
                placeholder="Choose…"
                options={approved.map((c) => ({ value: c.myParticipation!.id, label: c.name }))}
                error={errors.participationId?.message}
                {...register('participationId')}
              />
              <SelectField
                label="Content type"
                required
                options={KINDS}
                error={errors.kind?.message}
                {...register('kind')}
              />
              <TextAreaField
                label="Content link or description"
                required
                wrapperClassName="sm:col-span-2"
                hint="A URL to the draft or a description (3 to 2000 characters)."
                maxLength={2000}
                error={errors.contentRef?.message}
                {...register('contentRef')}
              />
              <div className="sm:col-span-2">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 size-4"
                    {...register('disclosureIncluded')}
                  />
                  I confirm this content includes the required advertising disclosure (for example
                  “#ad” or “paid partnership”).
                </label>
                {errors.disclosureIncluded?.message && (
                  <p role="alert" className="mt-1 text-xs text-danger">
                    {errors.disclosureIncluded.message}
                  </p>
                )}
              </div>
              {m.isError && (
                <p role="alert" className="text-sm text-danger sm:col-span-2">
                  {m.error.message}
                </p>
              )}
              <div className="sm:col-span-2">
                <Button type="submit" loading={m.isPending}>
                  Submit for review
                </Button>
              </div>
            </form>
          </Card>
        )}
      </QueryView>
      <h2 className="mb-3 font-display text-lg font-bold text-navy">Submitted this session</h2>
      {session.data.length === 0 ? (
        <p className="text-sm text-muted">Nothing submitted yet in this session.</p>
      ) : (
        <ul className="space-y-3">
          {session.data.map((s) => (
            <Card key={s.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-navy">
                  {nameOf(s.participantId)} · {s.kind.toLowerCase()}
                </p>
                <StatusBadge status={s.status} />
              </div>
              <p className="break-words text-sm text-ink">{s.contentRef}</p>
              <p className="text-xs text-muted">Submitted {formatDate(s.createdAt, true)}</p>
              <PublishedUrl s={s} />
            </Card>
          ))}
        </ul>
      )}
    </>
  );
}
