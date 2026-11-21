import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatBps, formatDate, formatPaise } from '@/lib/formatting';
import { getFieldSchema, getReadiness, getRevisions, productAction, qk } from './api';
import { missingRequiredFields } from './field-form';
import { checkReadiness, isReady } from './readiness';
import { messagesOf, publishProblems } from './server-errors';
import { ErrorList, Note, Section, shortId, toIso, useAction } from './ui';
import type { Product } from './types';

const asNum = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const asStr = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function ReadinessChecklist({ product }: { product: Product }) {
  const typed = product.category.vertical === 'LOAN' || product.category.vertical === 'INSURANCE';
  const sq = useQuery({
    queryKey: qk.fieldSchema(product.categoryId),
    queryFn: () => getFieldSchema(product.categoryId),
    enabled: typed,
  });
  const server = useQuery({
    queryKey: qk.readiness(product.id),
    queryFn: () => getReadiness(product.id),
  });
  const l = product.loan;
  const ins = product.insurance;
  const block = (l ?? ins) as Record<string, unknown> | null;
  const items = checkReadiness({
    partner: product.partner,
    dataSource: product.dataSource,
    lastVerifiedAt: product.lastVerifiedAt,
    disclaimers: product.disclaimers,
    loan: l
      ? {
          maxAmountMinor: l.maxAmountMinor,
          minRateBps: l.minRateBps,
          maxRateBps: l.maxRateBps,
          loanType: l.loanType,
          aprBps: l.aprBps,
          aprMinBps: asNum(l.aprMinBps),
          kfsUrl: asStr(l.kfsUrl),
          rateType: asStr(l.rateType),
          benchmark: asStr(l.benchmark),
        }
      : null,
    feeCount: l ? (product.loanFees?.length ?? 0) : undefined,
    insurance: ins
      ? {
          exclusions: ins.exclusions,
          policyType: ins.policyType,
          uin: asStr(ins.uin),
          claimSettlementRatioBps: asNum(ins.claimSettlementRatioBps),
          csrYear: asNum(ins.csrYear),
          csrSource: asStr(ins.csrSource),
          premiumFromMinor: asStr(ins.premiumFromMinor),
          premiumSource: asStr(ins.premiumSource),
          premiumAsOf: asStr(ins.premiumAsOf),
        }
      : null,
    missingRequired: sq.data
      ? missingRequiredFields(
          sq.data,
          block,
          (block?.categoryDetails ?? null) as Record<string, unknown> | null,
        )
      : undefined,
  });
  return (
    <div>
      <ul className="space-y-1.5 text-sm">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-2">
            {i.advisory ? (
              <Info className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
            ) : i.ok ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            ) : (
              <Circle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
            )}
            <span className="min-w-0 break-words">
              <span className="sr-only">
                {i.advisory ? 'Advisory: ' : i.ok ? 'Passed: ' : 'Failing: '}
              </span>
              {i.label}
              {i.detail && <span className="block text-xs text-muted">{i.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted">
        {isReady(items) ? 'All checks pass.' : 'Some checks fail.'} This quick check mirrors the
        server rules (age limit assumes the default of 90 days).
      </p>
      <div className="mt-3 border-t border-line pt-3" aria-live="polite">
        <p className="text-xs font-semibold text-ink">Server check (authoritative)</p>
        {server.isPending ? (
          <p className="text-xs text-muted">Checking…</p>
        ) : server.error ? (
          <p role="alert" className="text-xs text-danger">
            Could not run the server check.
          </p>
        ) : server.data.ready ? (
          <p className="text-xs text-success">The server reports this product ready to publish.</p>
        ) : (
          <ul className="mt-1 list-disc pl-5 text-xs text-danger">
            {server.data.problems.map((p, k) => (
              <li key={k}>{p}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function WorkflowPanel({ product }: { product: Product }) {
  const nav = useNavigate();
  const { principal } = useAuth();
  const inv = [qk.product(product.id), qk.products, qk.revisions(product.id)];
  const [confirm, setConfirm] = useState<'archive' | 'revise' | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishAt, setPublishAt] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const simple = useAction(
    (a: 'submit' | 'revise' | 'enable' | 'disable' | 'archive') => productAction(product.id, a),
    { invalidate: inv, success: 'Done', onSuccess: () => setConfirm(null) },
  );
  const publish = useAction(
    () => productAction(product.id, 'publish', publishAt ? { publishAt: toIso(publishAt) } : {}),
    {
      invalidate: inv,
      silent: true,
      success: () => (publishAt ? 'Publish scheduled' : 'Published'),
      onSuccess: () => {
        setPublishOpen(false);
        setProblems([]);
      },
    },
  );
  const dup = useAction(() => productAction(product.id, 'duplicate'), {
    invalidate: [qk.products],
    success: 'Duplicated as draft',
    onSuccess: (p) => nav(`/admin/products/${(p as Product).id}`),
  });
  const selfSubmitted = !!principal && product.submittedBy === principal.id;
  const s = product.status;
  return (
    <Section
      title="Workflow"
      hint="Draft, then in review, then published. The person who submits cannot publish."
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={s} />
        {product.enabled ? (
          <span className="text-xs text-muted">Enabled</span>
        ) : (
          <span className="text-xs text-warning">Disabled</span>
        )}
        <span className="text-xs text-muted">v{product.version}</span>
        {product.publishAt && s === 'IN_REVIEW' && (
          <span className="text-xs text-muted">
            Scheduled for {formatDate(product.publishAt, true)}
          </span>
        )}
      </div>
      <ReadinessChecklist product={product} />
      <div className="mt-4 flex flex-wrap gap-2">
        {s === 'DRAFT' && (
          <Can perm="products:edit">
            <Button size="sm" loading={simple.isPending} onClick={() => simple.mutate('submit')}>
              Submit for review
            </Button>
          </Can>
        )}
        {s === 'IN_REVIEW' && (
          <Can perm="products:publish">
            <Button
              size="sm"
              disabled={selfSubmitted}
              title={
                selfSubmitted
                  ? 'You submitted this product; another person must publish it.'
                  : undefined
              }
              onClick={() => {
                setProblems([]);
                setPublishOpen(true);
              }}
            >
              Publish…
            </Button>
          </Can>
        )}
        {(s === 'PUBLISHED' || s === 'IN_REVIEW') && (
          <Can perm="products:publish">
            <Button size="sm" variant="outline" onClick={() => setConfirm('revise')}>
              Revise (back to draft)
            </Button>
          </Can>
        )}
        {s !== 'ARCHIVED' && (
          <Can perm="products:publish">
            <Button
              size="sm"
              variant="outline"
              loading={simple.isPending}
              onClick={() => simple.mutate(product.enabled ? 'disable' : 'enable')}
            >
              {product.enabled ? 'Disable' : 'Enable'}
            </Button>
          </Can>
        )}
        <Can perm="products:create">
          <Button
            size="sm"
            variant="outline"
            loading={dup.isPending}
            onClick={() => dup.mutate(undefined)}
          >
            Duplicate
          </Button>
        </Can>
        {s !== 'ARCHIVED' && (
          <Can perm="products:archive">
            <Button size="sm" variant="danger" onClick={() => setConfirm('archive')}>
              Archive
            </Button>
          </Can>
        )}
      </div>
      {selfSubmitted && s === 'IN_REVIEW' && (
        <div className="mt-3">
          <Note tone="warn">
            Four-eyes rule: you submitted this product, so a different publisher must publish it.
          </Note>
        </div>
      )}
      {s === 'PUBLISHED' && (
        <div className="mt-3">
          <Note>
            Published products cannot be edited. Revise to move back to draft, edit, submit and
            publish again.
          </Note>
        </div>
      )}
      {simple.error ? (
        <div className="mt-3">
          <ErrorList items={messagesOf(simple.error)} />
        </div>
      ) : null}

      <ConfirmDialog
        open={confirm === 'archive'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Archive this product?"
        danger
        confirmLabel="Archive"
        loading={simple.isPending}
        body="Archiving is terminal: there is no way to unarchive. It is removed from the public catalog. Step-up verification may be requested."
        onConfirm={() => simple.mutate('archive')}
      />
      <ConfirmDialog
        open={confirm === 'revise'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Revise this product?"
        confirmLabel="Revise"
        loading={simple.isPending}
        body="This unpublishes the product and returns it to draft, clearing any submission or schedule."
        onConfirm={() => simple.mutate('revise')}
      />
      <Modal
        open={publishOpen}
        onOpenChange={setPublishOpen}
        title="Publish product"
        description="Publishes immediately, or at a future time if you set one. Rules are re-checked at that time."
      >
        <div className="space-y-4">
          <label className="block text-sm font-medium text-ink">
            Publish at (optional)
            <Input
              type="datetime-local"
              value={publishAt}
              onChange={(e) => setPublishAt(e.target.value)}
              className="mt-1.5"
            />
          </label>
          {problems.length > 0 && (
            <ErrorList title="The server rejected publishing:" items={problems} />
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPublishOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={publish.isPending}
              onClick={() =>
                publish.mutate(undefined, {
                  onError: (e) => setProblems(publishProblems(e) ?? messagesOf(e)),
                })
              }
            >
              {publishAt ? 'Schedule' : 'Publish now'}
            </Button>
          </div>
        </div>
      </Modal>
    </Section>
  );
}

export function RevisionsPanel({ id }: { id: string }) {
  const q = useQuery({ queryKey: qk.revisions(id), queryFn: () => getRevisions(id) });
  return (
    <Section
      title="Revisions"
      hint="Read-only history. The API does not return snapshots, so revisions cannot be compared or restored."
    >
      {q.isPending ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : q.error ? (
        <ErrorList items={messagesOf(q.error)} />
      ) : q.data?.length === 0 ? (
        <p className="text-sm text-muted">No revisions.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {q.data?.map((r) => (
            <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>
                <b>v{r.version}</b> {r.reason ?? ''}
              </span>
              <span className="text-xs text-muted">
                {formatDate(r.createdAt, true)} · by {shortId(r.changedBy)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Mirrors the public product shape (`toPublic`) for a quick visual check. Not the live public page. */
export function PreviewCard({ product }: { product: Product }) {
  const l = product.loan;
  const i = product.insurance;
  return (
    <Section
      title="Preview"
      hint="Approximation of the public card using the public product shape."
    >
      <article className="rounded-2xl border border-line p-4">
        <p className="text-xs text-muted">
          {product.partner.displayName} · {product.category.name}
        </p>
        <h3 className="text-lg font-bold">{product.name}</h3>
        {product.summary && <p className="mt-1 text-sm">{product.summary}</p>}
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
          {l && (
            <>
              <div>
                <dt className="text-xs text-muted">Amount</dt>
                <dd>
                  {formatPaise(l.minAmountMinor)} to {formatPaise(l.maxAmountMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Interest rate</dt>
                <dd>
                  {formatBps(l.minRateBps)} to {formatBps(l.maxRateBps)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Tenure</dt>
                <dd>
                  {l.minTenureMonths ?? '—'} to {l.maxTenureMonths ?? '—'} months
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">APR</dt>
                <dd>{l.aprBps != null ? formatBps(l.aprBps) : 'Not supplied'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Fees listed</dt>
                <dd>{product.loanFees?.length ?? 0}</dd>
              </div>
            </>
          )}
          {i && (
            <>
              <div>
                <dt className="text-xs text-muted">Cover</dt>
                <dd>
                  {formatPaise(i.minCoverMinor)} to {formatPaise(i.maxCoverMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Waiting period</dt>
                <dd>{i.waitingPeriodDays ?? '—'} days</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">IRDAI UIN</dt>
                <dd>{typeof i.uin === 'string' && i.uin ? i.uin : 'Not supplied'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Riders</dt>
                <dd>{product.riders?.length ?? 0}</dd>
              </div>
            </>
          )}
          {product.attributes.map((a) => (
            <div key={a.key}>
              <dt className="text-xs text-muted">{a.key}</dt>
              <dd>
                {String(a.valueNum ?? a.valueText ?? a.valueBool ?? '—')} {a.unit ?? ''}
              </dd>
            </div>
          ))}
        </dl>
        {product.benefits.length > 0 && (
          <ul className="mt-3 list-disc pl-5 text-sm">
            {product.benefits.map((b, k) => (
              <li key={k}>{b}</li>
            ))}
          </ul>
        )}
        {product.disclaimers.map((d, k) => (
          <p key={k} className="mt-2 text-xs text-muted">
            {d}
          </p>
        ))}
        <p className="mt-3 text-xs text-muted">
          Source: {product.dataSource ?? '—'} · Verified {formatDate(product.lastVerifiedAt)}
        </p>
      </article>
    </Section>
  );
}
