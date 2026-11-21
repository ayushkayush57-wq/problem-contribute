import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Skeleton, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatPaise } from '@/lib/formatting';
import * as api from './api';
import type { Extraction, VaultDoc } from './api';
import {
  confidenceLabel,
  fieldLabel,
  fromEditValue,
  isMoneyField,
  SimulatedExtractionBadge,
  toEditValue,
} from './parts';

const REVIEW_LABEL = {
  UNREVIEWED: 'Waiting for your check',
  CONFIRMED: 'Confirmed by you',
  CORRECTED: 'Corrected by you',
  REJECTED: 'Discarded',
} as const;
export const PREFILL_STORAGE_KEY = 'fincaploan.vault.prefill.v1';

function Fields({ ex, doc, onDone }: { ex: Extraction; doc: VaultDoc; onDone: () => void }) {
  const qc = useQueryClient();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [patch, setPatch] = useState<Record<string, string | number> | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: api.vq.extractions(doc.id) });
    onDone();
  };
  const review = useMutation({
    mutationFn: (b: {
      action: 'CONFIRM' | 'CORRECT' | 'REJECT';
      fields?: Record<string, string>;
    }) => api.reviewExtraction(ex.id, b),
    onSuccess: (r) => {
      toast.success(
        r.reviewStatus === 'REJECTED'
          ? 'Extracted values discarded'
          : 'Thanks, your values are saved',
      );
      setEdits({});
      refresh();
    },
  });
  const prefill = useMutation({
    mutationFn: () => api.prefillExtraction(ex.id),
    onSuccess: (r) => {
      setPatch(r.patch);
      try {
        sessionStorage.setItem(
          PREFILL_STORAGE_KEY,
          JSON.stringify({ patch: r.patch, simulated: r.simulated, at: Date.now() }),
        );
      } catch {
        /* storage unavailable: the on-screen list still works */
      }
    },
  });
  const unreviewed = ex.reviewStatus === 'UNREVIEWED';
  const changed = Object.entries(edits).filter(
    ([n, v]) => v !== toEditValue(n, ex.fields.find((f) => f.name === n)?.value ?? ''),
  );
  const canSave =
    changed.length > 0 &&
    changed.every(
      ([n, v]) => v.trim() !== '' && (!isMoneyField(n) || /^\d+(\.\d{1,2})?$/.test(v.trim())),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {ex.simulated && <SimulatedExtractionBadge />}
        <Badge
          tone={
            ex.reviewStatus === 'REJECTED'
              ? 'neutral'
              : ex.reviewStatus === 'UNREVIEWED'
                ? 'warning'
                : 'success'
          }
        >
          {REVIEW_LABEL[ex.reviewStatus]}
        </Badge>
        {ex.overallConfidenceBps !== null && (
          <span className="text-xs text-muted">
            Overall confidence {confidenceLabel(ex.overallConfidenceBps)}
          </span>
        )}
      </div>
      {ex.fields.length === 0 ? (
        <p className="text-sm text-muted">
          {ex.reviewStatus === 'REJECTED'
            ? 'You discarded these values and nothing was kept.'
            : 'Nothing could be read from this document.'}
        </p>
      ) : (
        <>
          <p className="text-sm">
            {unreviewed
              ? 'Check each value against your document. Nothing is used until you confirm it, and you can correct anything that is wrong.'
              : 'These are the values you checked.'}
          </p>
          <ul className="space-y-3">
            {ex.fields.map((f) => (
              <li key={f.name} className="rounded-2xl border border-line bg-surface-alt p-4">
                {unreviewed && !f.masked ? (
                  <TextField
                    label={fieldLabel(f.name)}
                    inputMode={isMoneyField(f.name) ? 'decimal' : undefined}
                    value={edits[f.name] ?? toEditValue(f.name, f.value)}
                    onChange={(e) => setEdits((s) => ({ ...s, [f.name]: e.target.value }))}
                    hint={`${isMoneyField(f.name) ? 'In rupees. ' : ''}Read with ${confidenceLabel(f.confidenceBps)} confidence${f.confidenceBps < 7000 ? ', please check carefully' : ''}`}
                  />
                ) : unreviewed && f.masked ? (
                  <TextField
                    label={`${fieldLabel(f.name)} (shown masked; type the full value only to correct it)`}
                    placeholder={f.value}
                    autoComplete="off"
                    maxLength={10}
                    value={edits[f.name] ?? ''}
                    onChange={(e) =>
                      setEdits((s) => ({ ...s, [f.name]: e.target.value.toUpperCase() }))
                    }
                    hint={`Currently ${f.value}. Read with ${confidenceLabel(f.confidenceBps)} confidence`}
                  />
                ) : (
                  <p className="text-sm">
                    <span className="font-medium text-navy">{fieldLabel(f.name)}: </span>
                    {isMoneyField(f.name) ? formatPaise(f.value) : f.value}
                    {f.source === 'USER' && (
                      <span className="ml-2 text-xs text-muted">(your entry)</span>
                    )}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {unreviewed && ex.fields.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button
            loading={review.isPending}
            disabled={changed.length > 0}
            onClick={() => review.mutate({ action: 'CONFIRM' })}
          >
            These values are correct
          </Button>
          <Button
            variant="outline"
            loading={review.isPending}
            disabled={!canSave}
            onClick={() =>
              review.mutate({
                action: 'CORRECT',
                fields: Object.fromEntries(changed.map(([n, v]) => [n, fromEditValue(n, v)])),
              })
            }
          >
            Save my corrections
          </Button>
          <Button
            variant="ghost"
            loading={review.isPending}
            onClick={() => review.mutate({ action: 'REJECT' })}
          >
            Discard these values
          </Button>
        </div>
      )}
      {(ex.reviewStatus === 'CONFIRMED' || ex.reviewStatus === 'CORRECTED') && (
        <div className="rounded-2xl bg-surface-blue p-4 text-sm">
          <p className="font-semibold text-navy">Use these values in the eligibility check?</p>
          <p className="mt-1 text-muted">
            Optional. This only prepares the values for the form; nothing is filled in until you
            choose, and you can still change them there.
          </p>
          {!patch ? (
            <Button
              className="mt-2"
              size="sm"
              variant="outline"
              loading={prefill.isPending}
              onClick={() => prefill.mutate()}
            >
              Prepare for the eligibility form
            </Button>
          ) : Object.keys(patch).length === 0 ? (
            <p className="mt-2" role="status">
              This document type has nothing the eligibility form can use.
            </p>
          ) : (
            <ul className="mt-2 list-inside list-disc" role="status">
              {Object.entries(patch).map(([k, v]) => (
                <li key={k}>
                  {fieldLabel(k)}:{' '}
                  {isMoneyField(k) || k === 'netMonthlyIncomeMinor' ? formatPaise(v) : String(v)}
                </li>
              ))}
              <li className="list-none pt-1 text-xs text-muted">
                Ready on this device. Open the eligibility check to use them.
              </li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function ExtractionDialog({
  doc,
  open,
  onOpenChange,
}: {
  doc: VaultDoc | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const id = doc?.id ?? '';
  const consents = useQuery({ queryKey: api.vq.consents, queryFn: api.getConsents, enabled: open });
  const list = useQuery({
    queryKey: api.vq.extractions(id),
    queryFn: () => api.listExtractions(id),
    enabled: open && !!doc,
  });
  const consent = consents.data?.find((c) => c.purpose === 'DOCUMENT_EXTRACTION');
  const [agree, setAgree] = useState(false);
  const grant = useMutation({
    mutationFn: () => api.setExtractConsent({ granted: true, version: consent!.version }),
    onSuccess: () => {
      toast.success('Consent recorded');
      void qc.invalidateQueries({ queryKey: api.vq.consents });
    },
  });
  const run = useMutation({
    mutationFn: () => api.extractDoc(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: api.vq.extractions(id) });
    },
  });
  const latest = list.data?.[0];

  let body;
  if (!doc) body = null;
  else if (consents.isLoading || list.isLoading)
    body = (
      <div role="status" aria-label="Loading">
        <Skeleton className="h-24 rounded-xl" />
      </div>
    );
  else if (consents.isError || list.isError)
    body = (
      <ErrorState
        error={consents.error ?? list.error}
        onRetry={() => {
          void consents.refetch();
          void list.refetch();
        }}
      />
    );
  else if (!consent?.granted)
    body = (
      <div className="space-y-3">
        <div className="rounded-lg border border-line bg-surface-blue/60 p-3">
          <p className="text-sm font-bold">Consent needed (version {consent?.version})</p>
          <p className="mt-1 text-sm">{consent?.text}</p>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-4"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
          />
          I have read this and I agree.
        </label>
        <Button
          onClick={() => grant.mutate()}
          disabled={!agree || !consent}
          loading={grant.isPending}
        >
          Agree and continue
        </Button>
      </div>
    );
  else if (!latest || latest.reviewStatus === 'REJECTED')
    body = (
      <div className="space-y-3">
        {latest && <p className="text-sm text-muted">Your earlier extraction was discarded.</p>}
        <p className="text-sm">
          We will read the text on this document and suggest values for you to check. We never use
          them without your confirmation.
        </p>
        <Button loading={run.isPending} onClick={() => run.mutate()}>
          {latest ? 'Read the document again' : 'Read this document'}
        </Button>
      </div>
    );
  else body = <Fields key={latest.id} ex={latest} doc={doc} onDone={() => undefined} />;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Check the values we read"
      description={doc ? `${doc.label ?? doc.filename ?? 'Document'}` : undefined}
      side
    >
      {body}
    </Modal>
  );
}
