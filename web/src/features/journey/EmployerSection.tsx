import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Badge, Card, SelectField, Skeleton, TextField } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import * as api from '@/features/vault/api';

const TONE = { PENDING: 'info', IN_PROGRESS: 'info', VERIFIED: 'success', FAILED: 'danger', WAIVED: 'neutral' } as const;
const TEXT = { PENDING: 'Waiting for our team', IN_PROGRESS: 'Being checked', VERIFIED: 'Verified', FAILED: 'Could not be verified', WAIVED: 'Not needed' } as const;
const METHODS = api.EMPLOYER_METHODS.map((m) => ({ value: m.value, label: m.label }));

export default function EmployerSection({ appId, open }: { appId: string; open: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: api.eq.mine(appId), queryFn: () => api.listEmployer(appId) });
  const [name, setName] = useState('');
  const [method, setMethod] = useState('PAYSLIP');
  const [hr, setHr] = useState('');
  const hrOk = method !== 'HR_EMAIL' || /^\S+@\S+\.\S+$/.test(hr.trim());
  const valid = name.trim().length >= 2 && hrOk;
  const submit = useMutation({
    mutationFn: () => api.submitEmployer(appId, { employerName: name.trim(), method, ...(method === 'HR_EMAIL' ? { hrEmail: hr.trim() } : {}) }),
    onSuccess: () => { toast.success('Sent for verification'); setName(''); setHr(''); void qc.invalidateQueries({ queryKey: api.eq.mine(appId) }); },
  });
  const rows = q.data ?? [];
  const busy = rows.some((r) => r.status === 'PENDING' || r.status === 'IN_PROGRESS');
  const verified = rows.some((r) => r.status === 'VERIFIED');
  return (
    <Card className="p-5" role="region" aria-labelledby="s-employer">
      <h2 id="s-employer" className="mb-1 text-lg font-bold text-navy">Employer verification</h2>
      <p className="text-sm text-muted">Tell us where you work and how we can confirm it. Our team checks it and the result shows here.</p>
      {q.isLoading ? <div role="status" aria-label="Loading" className="mt-3"><Skeleton className="h-12 rounded-lg" /></div>
        : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          : rows.length > 0 && (
            <ul className="mt-3 space-y-2" aria-label="Employer verification requests">{rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.employerName}</span><span className="text-muted">{titleCase(r.method)}</span><Badge tone={TONE[r.status]}>{TEXT[r.status]}</Badge></div>
                <p className="text-xs text-muted">Sent {formatDate(r.createdAt)}{r.verifiedAt ? `, decided ${formatDate(r.verifiedAt)}` : ''}</p>
                {r.message && <p className="mt-1">{r.message}</p>}
              </li>))}</ul>)}
      {!verified && !busy && (
        <form className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (valid) submit.mutate(); }}>
          <TextField label="Employer name" autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} disabled={!open} />
          <SelectField label="How can we verify it?" value={method} onChange={(e) => setMethod(e.target.value)} options={METHODS} disabled={!open} />
          {method === 'HR_EMAIL' && <TextField label="HR email address" type="email" autoComplete="off" value={hr} onChange={(e) => setHr(e.target.value)} error={hr && !hrOk ? 'Enter a valid email' : undefined} disabled={!open} wrapperClassName="sm:col-span-2" />}
          <div className="sm:col-span-2"><Button type="submit" loading={submit.isPending} disabled={!open || !valid}>Send for verification</Button></div>
        </form>)}
    </Card>
  );
}
