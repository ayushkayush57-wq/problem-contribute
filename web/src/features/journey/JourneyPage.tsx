import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Circle } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge, Card, SelectField, Skeleton, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { Page } from '@/features/account/pages/common';
import { SimulatedBadge } from '@/features/credit/parts';
import { formatBps, formatPaise, formatDate, titleCase } from '@/lib/formatting';
import { ApiError } from '@/lib/api/client';
import * as api from './api';
import CoApplicantSection from './CoApplicantSection';
import EmployerSection from './EmployerSection';
import type { Journey, JourneyConsent, KycView } from './api';

const TONE = { VERIFIED: 'success', ACTIVE: 'success', SIGNED: 'success', FAILED: 'danger', DECLINED: 'danger', REJECTED: 'danger', EXPIRED: 'neutral', CANCELLED: 'neutral', REVOKED: 'neutral', IN_PROGRESS: 'info', PENDING: 'info', SENT: 'info', REGISTERED: 'info' } as const;
const StatusBadge = ({ s }: { s: string }) => <Badge tone={(TONE as Record<string, 'success' | 'danger' | 'neutral' | 'info'>)[s] ?? 'neutral'}>{titleCase(s)}</Badge>;
const go = (url: string | null | undefined) => { if (url) window.location.assign(url); };

function Step({ id, title, done, children, simulated }: { id: string; title: string; done: boolean; children: React.ReactNode; simulated?: boolean }) {
  return (
    <Card className={`p-5 sm:p-6 ${done ? 'border-accent-deep/40' : ''}`} role="region" aria-labelledby={id}>
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        {done ? <CheckCircle2 className="size-6 text-success" aria-hidden /> : <Circle className="size-6 text-muted" aria-hidden />}
        <h2 id={id} className="font-display text-lg font-bold text-navy dark:text-white">{title}</h2>
        {done && <Badge tone="success">Done</Badge>}
        {simulated && <SimulatedBadge />}
      </div>
      {children}
    </Card>
  );
}

function latest(j: Journey, kind: KycView['kind']) { return j.kyc.find((k) => k.kind === kind); }
function KycLine({ k }: { k?: KycView }) {
  if (!k) return null;
  const s = k.summary;
  return (
    <div className="mt-2 text-sm" aria-live="polite">
      <StatusBadge s={k.status} />{' '}
      {s.panMasked && <span>PAN {s.panMasked}. </span>}
      {s.aadhaarMasked && <span>Aadhaar {s.aadhaarMasked}. </span>}
      {s.nameMasked && <span>Name {s.nameMasked}. </span>}
      {s.accountMasked && <span>Account {s.accountMasked}{s.bankName ? ` (${s.bankName})` : ''}. </span>}
      {k.failureReason && <span className="text-danger">{k.failureReason}</span>}
    </div>
  );
}

function ConsentGate({ purpose, consents, onDone, children }: { purpose: string; consents: JourneyConsent[]; onDone: () => void; children: React.ReactNode }) {
  const c = consents.find((x) => x.purpose === purpose);
  const [agree, setAgree] = useState(false);
  const m = useMutation({ mutationFn: (granted: boolean) => api.setJourneyConsent({ purpose, granted, version: c!.version }), onSuccess: () => { toast.success('Consent recorded'); onDone(); } });
  if (!c) return null;
  if (c.granted) return <>{children}</>;
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-line bg-surface-blue/60 p-3"><p className="text-sm font-bold">Consent needed (version {c.version})</p><p className="mt-1 text-sm">{c.text}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read this and I agree.</label>
      <Button onClick={() => m.mutate(true)} disabled={!agree} loading={m.isPending}>Agree and continue</Button>
    </div>
  );
}

export default function JourneyPage() {
  const { id = '' } = useParams(); const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const j = useQuery({ queryKey: api.jq.journey(id), queryFn: () => api.getJourney(id), retry: false });
  const consents = useQuery({ queryKey: api.jq.consents, queryFn: api.getJourneyConsents });
  const refresh = () => { void qc.invalidateQueries({ queryKey: api.jq.journey(id) }); void qc.invalidateQueries({ queryKey: api.jq.consents }); };

  // Return from a (simulated) provider page: finish the step on the server, then clean the URL.
  const handled = useRef(false);
  useEffect(() => {
    const kind = sp.get('return'); const rec = sp.get('rec');
    if (!kind || !rec || handled.current) return;
    handled.current = true;
    const hint = sp.get('hint') ?? undefined; const code = sp.get('code') ?? undefined;
    const run = async () => {
      if (kind === 'digilocker' && code) await api.returnDigiLocker(id, rec, code);
      else if (kind === 'video-kyc') await api.returnVideoKyc(id, rec, hint);
      else if (kind === 'aa') await api.returnAa(id, rec, hint);
      else if (kind === 'esign') await api.returnEsign(id, rec, hint);
      else if (kind === 'mandate') await api.returnMandate(id, rec, hint);
    };
    void run().then(() => toast.success('Step updated')).catch((e) => toast.error(e instanceof Error ? e.message : 'Could not update this step'))
      .finally(() => { setSp({}, { replace: true }); refresh(); });
  }, [sp]); // eslint-disable-line react-hooks/exhaustive-deps

  const notFound = j.error instanceof ApiError && j.error.status === 404;
  const body = j.isLoading ? <div role="status" aria-label="Loading" className="space-y-3"><Skeleton className="h-24 rounded-xl" /><Skeleton className="h-40 rounded-xl" /></div>
    : notFound ? <Card className="p-6 text-sm">We could not find that application. <Link className="font-semibold text-brand hover:underline" to="/account/applications">Back to applications</Link></Card>
    : j.isError ? <ErrorState error={j.error} onRetry={() => j.refetch()} />
    : <Steps j={j.data!} id={id} consents={consents.data ?? []} refresh={refresh} />;
  return (
    <Page title="Verification and signing" description="Complete identity checks, share bank statements, sign and set up repayment. Every step needs your consent.">
      <Button asChild variant="ghost" size="sm" className="mb-3"><Link to="/account/applications"><ArrowLeft className="size-4" aria-hidden />All applications</Link></Button>
      {body}
    </Page>
  );
}

function Steps({ j, id, consents, refresh }: { j: Journey; id: string; consents: JourneyConsent[]; refresh: () => void }) {
  const anySim = j.kyc.some((k) => k.simulated) || j.esign.some((e) => e.simulated) || j.mandates.some((m) => m.simulated) || j.accountAggregator.some((a) => a.analysis?.simulated);
  const doneCount = j.checklist.filter((c) => c.done).length;
  const dis = !j.open;
  const err = (e: unknown) => toast.error(e instanceof Error ? e.message : 'Something went wrong');

  const pan = latest(j, 'PAN'); const dl = latest(j, 'DIGILOCKER'); const vk = latest(j, 'VIDEO_KYC'); const bank = latest(j, 'BANK_PENNYDROP');
  const [panV, setPanV] = useState(''); const [panName, setPanName] = useState(''); const [acct, setAcct] = useState(''); const [ifsc, setIfsc] = useState('');
  const [handle, setHandle] = useState('');
  const [mKind, setMKind] = useState<'ENACH' | 'UPI_AUTOPAY'>('ENACH'); const [mAmt, setMAmt] = useState('25000'); const [bName, setBName] = useState(''); const [b4, setB4] = useState('');
  const [cancel, setCancel] = useState<string | null>(null);
  const done = (k: string) => j.checklist.find((c) => c.key === k)?.done ?? false;

  const panM = useMutation({ mutationFn: () => api.verifyPan(id, { pan: panV.trim().toUpperCase(), name: panName.trim() }), onSuccess: () => { setPanV(''); refresh(); }, onError: err });
  const dlM = useMutation({ mutationFn: () => api.startDigiLocker(id), onSuccess: (r) => { if (r.redirectUrl) go(r.redirectUrl); else refresh(); }, onError: err });
  const vkM = useMutation({ mutationFn: () => api.startVideoKyc(id), onSuccess: (r) => { if (r.sessionUrl) go(r.sessionUrl); else refresh(); }, onError: err });
  const bankM = useMutation({ mutationFn: () => api.verifyBank(id, { accountNumber: acct.trim(), ifsc: ifsc.trim().toUpperCase() }), onSuccess: () => { setAcct(''); refresh(); }, onError: err });
  const aaM = useMutation({ mutationFn: () => api.startAa(id, handle.trim()), onSuccess: (r) => { if (r.redirectUrl) go(r.redirectUrl); else refresh(); }, onError: err });
  const aaFetch = useMutation({ mutationFn: (aaId: string) => api.refetchAa(id, aaId), onSuccess: () => { toast.success('Figures refreshed'); refresh(); }, onError: err });
  const aaRevoke = useMutation({ mutationFn: (aaId: string) => api.revokeAa(id, aaId), onSuccess: () => { toast.success('Consent revoked'); refresh(); }, onError: err });
  const esM = useMutation({ mutationFn: () => api.startEsign(id), onSuccess: (r) => { if (r.signUrl) go(r.signUrl); else refresh(); }, onError: err });
  const mdM = useMutation({
    mutationFn: () => api.startMandate(id, { kind: mKind, maxAmountMinor: String(Math.round(Number(mAmt) * 100)), ...(bank?.status === 'VERIFIED' ? {} : { bankName: bName.trim(), accountLast4: b4 }) }),
    onSuccess: (r) => { if (r.authUrl) go(r.authUrl); else refresh(); }, onError: err,
  });
  const mdCancel = useMutation({ mutationFn: (mid: string) => api.cancelMandate(id, mid), onSuccess: () => { toast.success('Mandate cancelled'); setCancel(null); refresh(); }, onError: err });
  const aa = j.accountAggregator[0]; const an = aa?.analysis;
  const es = j.esign[0]; const md = j.mandates.find((m) => m.status !== 'CANCELLED' && m.status !== 'FAILED') ?? j.mandates[0];
  const bankVerified = bank?.status === 'VERIFIED';
  const amtOk = /^\d{1,9}$/.test(mAmt) && Number(mAmt) >= 10;

  return (
    <div className="space-y-4">
      {anySim && <p className="rounded-lg bg-amber-50 p-3 text-sm text-warning" role="note"><strong>Simulated providers.</strong> Verification, signing and mandate steps below run against development simulators. Nothing is real.</p>}
      {dis && <p className="rounded-lg bg-surface-blue p-3 text-sm" role="status">This application is closed, so steps are read-only.</p>}
      <Card className="bg-surface-blue p-5 sm:p-6" role="region" aria-labelledby="s-check">
        <h2 id="s-check" className="font-display text-xl font-bold text-navy dark:text-white">Your checklist <span className="text-sm font-normal text-muted">({doneCount} of {j.checklist.length} done)</span></h2>
        <div aria-hidden className="mt-3 h-2.5 overflow-hidden rounded-full bg-surface"><div className="h-full rounded-full bg-grad-brand transition-all duration-500" style={{ width: `${j.checklist.length ? (doneCount / j.checklist.length) * 100 : 0}%` }} /></div>
        <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">{j.checklist.map((c) => <li key={c.key} className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2 text-sm font-medium">{c.done ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <Circle className="size-4 text-muted" aria-hidden />}{c.label}<span className="sr-only">: {c.done ? 'done' : 'to do'}</span></li>)}</ul>
      </Card>

      <Step id="s-pan" title="PAN verification" done={done('PAN')} simulated={pan ? pan.simulated : undefined}>
        <ConsentGate purpose="KYC_VERIFICATION" consents={consents} onDone={refresh}>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (panV && panName.trim().length >= 2) panM.mutate(); }}>
            <TextField label="PAN" autoComplete="off" maxLength={10} placeholder="ABCDE1234F" value={panV} onChange={(e) => setPanV(e.target.value)} disabled={dis} wrapperClassName="min-w-[12rem] flex-1" />
            <TextField label="Full name as on PAN" autoComplete="name" value={panName} onChange={(e) => setPanName(e.target.value)} disabled={dis} wrapperClassName="min-w-[12rem] flex-1" />
            <Button type="submit" loading={panM.isPending} disabled={dis || panName.trim().length < 2 || !/^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(panV.trim())}>Verify PAN</Button>
          </form>
          <KycLine k={pan} />
        </ConsentGate>
      </Step>

      <Step id="s-dl" title="DigiLocker documents" done={done('DIGILOCKER')} simulated={dl?.simulated}>
        <ConsentGate purpose="KYC_VERIFICATION" consents={consents} onDone={refresh}>
          <p className="mb-2 text-sm text-muted">You are sent to DigiLocker to share your ID. We keep only masked details such as the last 4 digits; your full Aadhaar number is never stored.</p>
          <Button onClick={() => dlM.mutate()} loading={dlM.isPending} disabled={dis || dl?.status === 'VERIFIED'}>{dl?.status === 'VERIFIED' ? 'Verified' : 'Continue with DigiLocker'}</Button>
          <KycLine k={dl} />
        </ConsentGate>
      </Step>

      <Step id="s-vk" title="Video KYC" done={done('VIDEO_KYC')} simulated={vk?.simulated}>
        <ConsentGate purpose="KYC_VERIFICATION" consents={consents} onDone={refresh}>
          <p className="mb-2 text-sm text-muted">A short live video session with liveness check. If it does not work for you, an agent can help.</p>
          <Button onClick={() => vkM.mutate()} loading={vkM.isPending} disabled={dis || vk?.status === 'VERIFIED'}>{vk?.status === 'VERIFIED' ? 'Verified' : vk?.status === 'IN_PROGRESS' ? 'Restart video KYC' : 'Start video KYC'}</Button>
          <KycLine k={vk} />
        </ConsentGate>
      </Step>

      <Step id="s-bank" title="Bank account verification" done={done('BANK_PENNYDROP')} simulated={bank?.simulated}>
        <ConsentGate purpose="KYC_VERIFICATION" consents={consents} onDone={refresh}>
          <p className="mb-2 text-sm text-muted">We send a tiny test credit to confirm the account is yours. The account number is stored encrypted and shown masked.</p>
          <form className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); bankM.mutate(); }}>
            <TextField label="Account number" inputMode="numeric" autoComplete="off" value={acct} onChange={(e) => setAcct(e.target.value.replace(/\D/g, ''))} maxLength={18} disabled={dis} />
            <TextField label="IFSC" autoComplete="off" value={ifsc} onChange={(e) => setIfsc(e.target.value)} maxLength={11} disabled={dis} />
            <Button type="submit" loading={bankM.isPending} disabled={dis || !/^\d{9,18}$/.test(acct) || !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(ifsc)}>Verify</Button>
          </form>
          <KycLine k={bank} />
        </ConsentGate>
      </Step>

      <Step id="s-aa" title="Bank statements (Account Aggregator)" done={done('AA')} simulated={an?.simulated}>
        <ConsentGate purpose="ACCOUNT_AGGREGATOR_ANALYSIS" consents={consents} onDone={refresh}>
          <p className="mb-2 text-sm text-muted">Share 6 months of statements through an RBI-registered Account Aggregator. We keep only summary figures, never transactions.</p>
          {(!aa || aa.status !== 'ACTIVE') && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); aaM.mutate(); }}>
              <TextField label="Your AA handle" placeholder="yourname@provider" autoComplete="off" value={handle} onChange={(e) => setHandle(e.target.value)} disabled={dis} wrapperClassName="min-w-[12rem] flex-1" hint="For example 9876543210@onemoney" />
              <Button type="submit" loading={aaM.isPending} disabled={dis || !/^[a-zA-Z0-9._-]{3,64}@[a-zA-Z0-9]{2,30}$/.test(handle.trim())}>Request consent</Button>
            </form>
          )}
          {aa && <p className="mt-2 text-sm">Consent status: <StatusBadge s={aa.status} /></p>}
          {an && (
            <>
            <dl className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-surface-blue p-3 text-sm sm:grid-cols-3" aria-label="Bank statement analysis">
              <div><dt className="text-xs text-muted">Average monthly income</dt><dd className="font-bold">{formatPaise(an.monthlyIncomeMinor)}</dd></div>
              <div><dt className="text-xs text-muted">Monthly EMI obligations</dt><dd className="font-bold">{formatPaise(an.emiObligationMinor)}</dd></div>
              <div><dt className="text-xs text-muted">EMI to income (FOIR)</dt><dd className="font-bold">{formatBps(an.foirBps)}</dd></div>
              <div><dt className="text-xs text-muted">Average balance</dt><dd className="font-bold">{formatPaise(an.avgBalanceMinor)}</dd></div>
              <div><dt className="text-xs text-muted">Bounced payments</dt><dd className="font-bold">{an.bounceCount}</dd></div>
              <div><dt className="text-xs text-muted">Cash-flow score</dt><dd className="font-bold">{an.cashFlowScore} / 100</dd></div>
            </dl>
            <p className="mt-1 text-xs text-muted">Based on {an.monthsAnalysed} months, fetched {formatDate(an.fetchedAt)}.</p>
            </>
          )}
          {aa?.status === 'ACTIVE' && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" loading={aaFetch.isPending} onClick={() => aaFetch.mutate(aa.id)} disabled={dis}>Refresh figures</Button>
              <Button size="sm" variant="danger" loading={aaRevoke.isPending} onClick={() => aaRevoke.mutate(aa.id)}>Revoke consent</Button>
            </div>
          )}
        </ConsentGate>
      </Step>

      <Step id="s-es" title="e-Sign agreement" done={done('ESIGN')} simulated={es?.simulated}>
        <Button onClick={() => esM.mutate()} loading={esM.isPending} disabled={dis || es?.status === 'SIGNED'}>{es?.status === 'SIGNED' ? 'Signed' : es?.status === 'SENT' ? 'Resume signing' : 'Review and e-Sign'}</Button>
        {es && <p className="mt-2 text-sm">Status: <StatusBadge s={es.status} />{es.signedAt ? ` on ${formatDate(es.signedAt)}` : ''}</p>}
      </Step>

      <Step id="s-md" title="Repayment mandate (e-NACH / UPI AutoPay)" done={done('MANDATE')} simulated={md?.simulated}>
        {md && md.status !== 'FAILED' && md.status !== 'CANCELLED' ? (
          <div className="text-sm"><p>{md.kind === 'ENACH' ? 'e-NACH' : 'UPI AutoPay'} on {md.bankMasked}, up to {formatPaise(md.maxAmountMinor)}: <StatusBadge s={md.status} /></p>
            <Button size="sm" variant="danger" className="mt-2" onClick={() => setCancel(md.id)}>Cancel mandate</Button></div>
        ) : (
          <form className="grid grid-cols-1 gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); mdM.mutate(); }}>
            <SelectField label="Type" value={mKind} onChange={(e) => setMKind(e.target.value as 'ENACH' | 'UPI_AUTOPAY')} options={[{ value: 'ENACH', label: 'e-NACH (bank account)' }, { value: 'UPI_AUTOPAY', label: 'UPI AutoPay' }]} disabled={dis} />
            <TextField label="Maximum debit per month (₹)" inputMode="numeric" value={mAmt} onChange={(e) => setMAmt(e.target.value.replace(/\D/g, ''))} disabled={dis} />
            {!bankVerified && <>
              <TextField label="Bank name" value={bName} onChange={(e) => setBName(e.target.value)} disabled={dis} hint="Or verify your bank account above" />
              <TextField label="Last 4 digits of account" inputMode="numeric" maxLength={4} value={b4} onChange={(e) => setB4(e.target.value.replace(/\D/g, ''))} disabled={dis} />
            </>}
            <div className="sm:col-span-2"><Button type="submit" loading={mdM.isPending} disabled={dis || !amtOk || (!bankVerified && (bName.trim().length < 2 || b4.length !== 4))}>Set up mandate</Button></div>
          </form>
        )}
      </Step>
      <CoApplicantSection appId={id} open={j.open} />
      <EmployerSection appId={id} open={j.open} />
      <ConfirmDialog open={!!cancel} onOpenChange={(o) => !o && setCancel(null)} title="Cancel this mandate?" danger confirmLabel="Cancel mandate" loading={mdCancel.isPending} onConfirm={() => cancel && mdCancel.mutate(cancel)} body="The lender will no longer be able to debit this account under this mandate." />
    </div>
  );
}
