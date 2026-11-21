import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { keepPreviousData } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextField, TextAreaField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { PageSpinner, ErrorState } from '@/components/feedback/feedback';
import {
  ConfirmDialog,
  DataTable,
  DetailGrid,
  Field,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate, formatPaise, titleCase } from '@/lib/formatting';
import {
  K,
  addCreative,
  addLandingPage,
  campaignAction,
  decideParticipant,
  getCampaign,
  inviteParticipant,
  listCampaignLinks,
  listParticipants,
  listProducts,
  reviewContent,
  revokeLink,
  setCampaignProducts,
  useNameLookups,
} from './api';
import { Notice, ShortId, Tabs, useAction } from './ui';
import {
  CAMPAIGN_ACTION_PERM,
  campaignReadiness,
  isCampaignClosed,
  isCampaignEditable,
  legalCampaignActions,
  type CampaignAction,
} from './lib/transitions';
import { minorToRupeesInput, rupeesToMinor } from './lib/converters';
import { canRevokeLink, linkState } from './lib/links';
import type {
  CampaignDetail as CD,
  ContentSubmission,
  Participant,
  SubmissionVerdict,
  TrackingLinkRow,
} from './types';

const COPY: Record<
  CampaignAction,
  {
    label: string;
    body: string;
    danger?: boolean;
    reason?: { label: string; min?: number; max?: number };
  }
> = {
  submit: {
    label: 'Submit for approval',
    body: 'Requires at least one product, one landing page, compliance notes and a future end date. You will not be able to approve this campaign yourself.',
  },
  approve: {
    label: 'Approve',
    body: 'Starts the campaign (or schedules it if the start date is in the future). Needs step-up verification. The approver must differ from the submitter.',
  },
  'send-back': {
    label: 'Send back to draft',
    body: 'Returns the campaign to DRAFT for editing. The reason is written to the audit log only; it is not shown to the submitter.',
    reason: { label: 'Reason (3–300 characters)', min: 3, max: 300 },
  },
  pause: {
    label: 'Pause',
    body: 'Links stop resolving while paused.',
    reason: { label: 'Reason (optional)', max: 300 },
  },
  resume: {
    label: 'Resume',
    body: 'Sets the campaign ACTIVE again. Links only resolve inside the start/end window.',
  },
  cancel: {
    label: 'Cancel campaign',
    body: 'Final. New conversions will be rejected and links stop resolving. Needs step-up verification.',
    danger: true,
    reason: { label: 'Reason (optional)', max: 300 },
  },
  archive: { label: 'Archive', body: 'Archived campaigns are final.' },
};

export default function CampaignDetail() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: [...K.campaigns, id], queryFn: () => getCampaign(id) });
  if (q.isLoading) return <PageSpinner />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data;
  return (
    <>
      <PageHeader
        title={c.name}
        breadcrumbs={[{ label: 'Campaigns', to: '/admin/campaigns' }, { label: c.code }]}
        description={c.publicId}
        actions={
          <>
            {isCampaignEditable(c.status) && (
              <Can perm="campaigns:create">
                <Button asChild size="sm" variant="outline">
                  <Link to={`/admin/campaigns/${c.id}/edit`}>Edit</Link>
                </Button>
              </Can>
            )}
            <Actions c={c} />
          </>
        }
      />
      <div className="mb-4">
        <StatusBadge status={c.status} />
      </div>
      <Tabs
        tabs={[
          { value: 'overview', label: 'Overview', content: <Overview c={c} /> },
          {
            value: 'products',
            label: `Products (${c.products.length})`,
            content: (
              <Products
                key={c.products
                  .map((p) => p.productId)
                  .sort()
                  .join(',')}
                c={c}
              />
            ),
          },
          { value: 'assets', label: 'Landing pages & creatives', content: <Assets c={c} /> },
          {
            value: 'participants',
            label: `Participants (${c._count.participants})`,
            content: <Participants c={c} />,
          },
          { value: 'links', label: 'Links', content: <Links c={c} /> },
        ]}
      />
    </>
  );
}

function Actions({ c }: { c: CD }) {
  const { can } = useAuth();
  const [act, setAct] = useState<CampaignAction | null>(null);
  const m = useAction(
    (v: { a: CampaignAction; reason?: string }) => campaignAction(c.id, v.a, v.reason),
    [K.campaigns],
    'Campaign updated',
    () => setAct(null),
  );
  const ready = campaignReadiness(c, {
    products: c.products.length,
    landingPages: c.landingPages.length,
  });
  return (
    <>
      {legalCampaignActions(c.status)
        .filter((a) => can(CAMPAIGN_ACTION_PERM[a]))
        .map((a) => (
          <Button
            key={a}
            size="sm"
            variant={
              COPY[a].danger ? 'danger' : a === 'submit' || a === 'approve' ? 'primary' : 'outline'
            }
            onClick={() => setAct(a)}
          >
            {COPY[a].label}
          </Button>
        ))}
      {act && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAct(null)}
          title={`${COPY[act].label}?`}
          danger={COPY[act].danger}
          confirmLabel={COPY[act].label}
          loading={m.isPending}
          reason={COPY[act].reason}
          body={
            <div className="space-y-3">
              <p>{COPY[act].body}</p>
              {act === 'submit' && ready.problems.length > 0 && (
                <Notice tone="warning" title="Not ready to submit">
                  <ul className="list-disc pl-5">
                    {ready.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </Notice>
              )}
            </div>
          }
          onConfirm={(reason) => m.mutate({ a: act, reason: reason || undefined })}
        />
      )}
    </>
  );
}

function Overview({ c }: { c: CD }) {
  const r = campaignReadiness(c, {
    products: c.products.length,
    landingPages: c.landingPages.length,
  });
  const showReady = c.status === 'DRAFT' || c.status === 'PENDING_APPROVAL';
  return (
    <div className="space-y-4">
      {showReady && r.problems.length > 0 && (
        <Notice tone="warning" title="Submit prerequisites missing">
          <ul className="list-disc pl-5">
            {r.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Notice>
      )}
      {showReady && r.problems.length === 0 && (
        <Notice title="Ready">
          All submit prerequisites seen by this page are met. The server re-checks them on submit.
        </Notice>
      )}
      {r.warnings.map((w) => (
        <Notice key={w} tone="warning">
          {w}
        </Notice>
      ))}
      {!showReady && new Date(c.endsAt) <= new Date() && !isCampaignClosed(c.status) && (
        <Notice tone="warning">
          The end date is in the past; the campaign will be completed automatically.
        </Notice>
      )}
      <Card className="p-5">
        <DetailGrid>
          <Field label="Code">{c.code}</Field>
          <Field label="Starts">{formatDate(c.startsAt, true)}</Field>
          <Field label="Ends">{formatDate(c.endsAt, true)}</Field>
          <Field label="Attribution">
            {titleCase(c.attributionModel)} · {c.attributionWindowDays} days
          </Field>
          <Field label="Qualifying event">{titleCase(c.qualifyingEvent)}</Field>
          <Field label="Geo">{c.geo.join(', ') || '—'}</Field>
          <Field label="Budget">
            {c.budgetMinor ? formatPaise(c.budgetMinor, { decimals: true }) : 'No cap'}
          </Field>
          <Field label="Committed">{formatPaise(c.committedMinor, { decimals: true })}</Field>
          <Field label="Conversions">
            {c.conversionsUsed}
            {c.maxConversions ? ` / ${c.maxConversions}` : ''}
          </Field>
          <Field label="Daily cap">{c.dailyConversionCap ?? '—'}</Field>
          <Field label="Content approval required">
            {c.requiresContentApproval ? 'Yes' : 'No'}
          </Field>
          <Field label="Audience">{c.audience}</Field>
          <Field label="Approved">{formatDate(c.approvedAt, true)}</Field>
          <Field label="Links">{c._count.links}</Field>
          <Field label="Participants">{c._count.participants}</Field>
        </DetailGrid>
        {c.description && <p className="mt-4 whitespace-pre-line text-sm">{c.description}</p>}
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <h3 className="text-xs font-medium uppercase text-muted">Promo terms</h3>
            <p className="whitespace-pre-line text-sm">{c.promoTerms ?? '—'}</p>
          </div>
          <div>
            <h3 className="text-xs font-medium uppercase text-muted">Compliance notes</h3>
            <p className="whitespace-pre-line text-sm">{c.complianceNotes ?? '—'}</p>
          </div>
        </div>
      </Card>
    </div>
  );
}

function Products({ c }: { c: CD }) {
  const editable = isCampaignEditable(c.status);
  const [sel, setSel] = useState<Map<string, string>>(
    () => new Map(c.products.map((p) => [p.productId, ''])),
  );
  const [term, setTerm] = useState('');
  const q = useQuery({
    queryKey: ['growth', 'product-picker', term],
    queryFn: () => listProducts({ q: term, pageSize: 25 }),
    placeholderData: keepPreviousData,
    enabled: editable,
  });
  const m = useAction(
    () => setCampaignProducts(c.id, [...sel.keys()]),
    [K.campaigns],
    'Products saved',
  );
  const toggle = (id: string, name: string) =>
    setSel((s) => {
      const n = new Map(s);
      if (n.has(id)) n.delete(id);
      else n.set(id, name);
      return n;
    });
  const nameOf = (id: string) => sel.get(id) || q.data?.items.find((p) => p.id === id)?.name || '';
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Card className="p-5">
        <h3 className="mb-3 font-bold">Selected ({sel.size})</h3>
        {sel.size === 0 ? (
          <p className="text-sm text-muted">No products selected.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {[...sel.keys()].map((id) => (
              <li key={id} className="flex items-center justify-between gap-2">
                <span>{nameOf(id) || <ShortId id={id} />}</span>
                {editable && (
                  <Button size="sm" variant="ghost" onClick={() => toggle(id, '')}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {editable ? (
          <Can perm="campaigns:create">
            <Button className="mt-4" loading={m.isPending} onClick={() => m.mutate(undefined)}>
              Save product selection
            </Button>
          </Can>
        ) : (
          <p className="mt-3 text-xs text-muted">
            Products can be changed only while the campaign is a draft. Names are unavailable for
            saved products (API returns ids only).
          </p>
        )}
      </Card>
      {editable && (
        <Card className="space-y-3 p-5">
          <h3 className="font-bold">Add products</h3>
          <SearchBox
            value={term}
            onChange={setTerm}
            placeholder="Search product name…"
            label="Search products"
          />
          {q.error ? (
            <ErrorState compact error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {q.data?.items.map((p) => (
                <li key={p.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-blue">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={sel.has(p.id)}
                      onChange={() => toggle(p.id, p.name)}
                    />
                    <span>{p.name}</span>
                    <span className="text-xs text-muted">
                      {p.partner?.displayName} · {p.status && titleCase(p.status)}
                    </span>
                  </label>
                </li>
              ))}
              {q.data?.items.length === 0 && (
                <li className="text-sm text-muted">No products match.</li>
              )}
            </ul>
          )}
          <p className="text-xs text-muted">
            Showing the first 25 matches; refine the search to find others.
          </p>
        </Card>
      )}
    </div>
  );
}

function Assets({ c }: { c: CD }) {
  const closed = isCampaignClosed(c.status);
  const [lp, setLp] = useState({ path: '/', label: '' });
  const [cr, setCr] = useState({
    kind: 'BANNER' as 'BANNER' | 'BRIEF' | 'COPY' | 'VIDEO',
    title: '',
    ref: '',
    approved: false,
  });
  const lpM = useAction(
    () => addLandingPage(c.id, lp),
    [K.campaigns],
    'Landing page added',
    () => setLp({ path: '/', label: '' }),
  );
  const crM = useAction(
    () => addCreative(c.id, { ...cr, ...(cr.approved ? { approved: true } : {}) }),
    [K.campaigns],
    'Creative added',
    () => setCr({ ...cr, title: '', ref: '' }),
  );
  const pathOk = /^\/[A-Za-z0-9\-._~/%]{0,200}$/.test(lp.path) && lp.label.trim().length >= 2;
  const crOk = cr.title.trim().length >= 2 && cr.ref.trim().length >= 1;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Card className="space-y-3 p-5">
        <h3 className="font-bold">Landing pages</h3>
        {c.landingPages.length === 0 ? (
          <p className="text-sm text-muted">None yet. At least one is needed to submit.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {c.landingPages.map((l) => (
              <li key={l.id}>
                <code>{l.path}</code> · {l.label}
              </li>
            ))}
          </ul>
        )}
        <Can perm="campaigns:create">
          {closed ? (
            <p className="text-xs text-muted">Campaign is closed.</p>
          ) : (
            <form
              className="space-y-3 border-t border-line pt-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (pathOk) lpM.mutate(undefined);
              }}
            >
              <TextField
                label="Path"
                hint="Internal path starting with /"
                value={lp.path}
                onChange={(e) => setLp({ ...lp, path: e.target.value })}
                error={
                  lp.path && !pathOk && lp.label
                    ? 'Use an internal path like /loans/personal'
                    : undefined
                }
              />
              <TextField
                label="Label"
                value={lp.label}
                onChange={(e) => setLp({ ...lp, label: e.target.value })}
              />
              <Button type="submit" size="sm" disabled={!pathOk} loading={lpM.isPending}>
                Add landing page
              </Button>
              <p className="text-xs text-muted">
                Landing pages cannot be edited or removed after adding.
              </p>
            </form>
          )}
        </Can>
      </Card>
      <Card className="space-y-3 p-5">
        <h3 className="font-bold">Creatives</h3>
        {c.creatives.length === 0 ? (
          <p className="text-sm text-muted">None yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {c.creatives.map((x) => (
              <li key={x.id}>
                {titleCase(x.kind)} · {x.title} · <span className="text-muted">{x.ref}</span> ·{' '}
                {x.approved ? 'Visible to publishers' : 'Hidden (not approved)'}
              </li>
            ))}
          </ul>
        )}
        <Can perm="campaigns:create">
          <form
            className="space-y-3 border-t border-line pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (crOk) crM.mutate(undefined);
            }}
          >
            <SelectField
              label="Kind"
              value={cr.kind}
              onChange={(e) => setCr({ ...cr, kind: e.target.value as typeof cr.kind })}
              options={['BANNER', 'BRIEF', 'COPY', 'VIDEO'].map((k) => ({
                value: k,
                label: titleCase(k),
              }))}
            />
            <TextField
              label="Title"
              value={cr.title}
              onChange={(e) => setCr({ ...cr, title: e.target.value })}
            />
            <TextAreaField
              label="Reference (URL or text)"
              value={cr.ref}
              onChange={(e) => setCr({ ...cr, ref: e.target.value })}
            />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={cr.approved}
                onChange={(e) => setCr({ ...cr, approved: e.target.checked })}
              />
              Approved (visible to publishers)
            </label>
            <Button type="submit" size="sm" disabled={!crOk} loading={crM.isPending}>
              Add creative
            </Button>
            <p className="text-xs text-muted">
              Creatives cannot be approved, edited or deleted afterwards: set the approval flag now.
            </p>
          </form>
        </Can>
      </Card>
    </div>
  );
}

function Participants({ c }: { c: CD }) {
  const q = useQuery({
    queryKey: [...K.campaigns, c.id, 'participants'],
    queryFn: () => listParticipants(c.id),
  });
  const [invite, setInvite] = useState(false);
  const [decide, setDecide] = useState<Participant | null>(null);
  const [review, setReview] = useState<ContentSubmission | null>(null);
  return (
    <div className="space-y-4">
      <Can perm="campaigns:participants">
        <div>
          <Button size="sm" disabled={isCampaignClosed(c.status)} onClick={() => setInvite(true)}>
            Invite publisher
          </Button>
        </div>
      </Can>
      {q.isLoading ? (
        <PageSpinner />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable<Participant>
          caption="Participants"
          rows={q.data}
          rowKey={(r) => r.id}
          empty={<Notice>No participants yet.</Notice>}
          columns={[
            {
              key: 'p',
              header: 'Publisher',
              cell: (r) => (
                <div>
                  <Link
                    className="font-medium text-brand hover:underline"
                    to={`/admin/publishers/${r.publisherId}`}
                  >
                    {r.publisher.displayName}
                  </Link>
                  <p className="text-xs text-muted">
                    {r.publisher.publicId} · {titleCase(r.publisher.status)}
                  </p>
                </div>
              ),
            },
            { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
            {
              key: 't',
              header: 'Fixed per conversion',
              cell: (r) =>
                typeof r.terms?.fixedPerConversionMinor === 'number'
                  ? formatPaise(r.terms.fixedPerConversionMinor, { decimals: true })
                  : 'Uses commission rules',
            },
            {
              key: 'c',
              header: 'Content',
              cell: (r) =>
                r.submissions.length === 0 ? (
                  '—'
                ) : (
                  <ul className="space-y-1">
                    {r.submissions.map((s) => (
                      <li key={s.id} className="flex items-center gap-2">
                        <StatusBadge status={s.status} />
                        {s.status === 'SUBMITTED' && (
                          <Can perm="content:review">
                            <Button size="sm" variant="ghost" onClick={() => setReview(s)}>
                              Review
                            </Button>
                          </Can>
                        )}
                      </li>
                    ))}
                  </ul>
                ),
            },
            {
              key: 'a',
              header: '',
              cell: (r) => (
                <Can perm="campaigns:participants">
                  <Button size="sm" variant="outline" onClick={() => setDecide(r)}>
                    Decide
                  </Button>
                </Can>
              ),
            },
          ]}
        />
      )}
      {invite && <InviteDialog c={c} onClose={() => setInvite(false)} />}
      {decide && <DecideDialog c={c} p={decide} onClose={() => setDecide(null)} />}
      {review && <ReviewDialog s={review} c={c} onClose={() => setReview(null)} />}
    </div>
  );
}

function TermsField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const bad =
    value.trim() !== '' && (rupeesToMinor(value) === null || (rupeesToMinor(value) ?? 0) < 0);
  return (
    <TextField
      label="Fixed commission per conversion (₹, optional)"
      inputMode="decimal"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={bad ? 'Enter a rupee amount' : undefined}
      hint="If set, this OVERRIDES commission rules for this publisher on this campaign."
    />
  );
}
const termsBody = (v: string) =>
  v.trim() ? { terms: { fixedPerConversionMinor: rupeesToMinor(v) as number } } : {};

function InviteDialog({ c, onClose }: { c: CD; onClose: () => void }) {
  const { publishers } = useNameLookups();
  const [pid, setPid] = useState('');
  const [fixed, setFixed] = useState('');
  const active = publishers.filter((p) => p.status === 'ACTIVE');
  const m = useAction(
    () => inviteParticipant(c.id, { publisherId: pid, ...termsBody(fixed) }),
    [K.campaigns],
    'Publisher invited',
    onClose,
  );
  const bad = fixed.trim() !== '' && (rupeesToMinor(fixed) ?? -1) < 0;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Invite publisher"
      description="Only ACTIVE publishers can be invited. The list shows the first 100 publishers."
    >
      <div className="space-y-4">
        <SelectField
          label="Publisher"
          value={pid}
          onChange={(e) => setPid(e.target.value)}
          placeholder="Select…"
          options={active.map((p) => ({ value: p.id, label: `${p.displayName} (${p.publicId})` }))}
        />
        <TextField
          label="Or paste publisher UUID"
          value={pid}
          onChange={(e) => setPid(e.target.value.trim())}
        />
        <TermsField value={fixed} onChange={setFixed} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!/^[0-9a-f-]{36}$/i.test(pid) || bad}
            loading={m.isPending}
            onClick={() => m.mutate(undefined)}
          >
            Invite
          </Button>
        </div>
      </div>
    </Modal>
  );
}
function DecideDialog({ c, p, onClose }: { c: CD; p: Participant; onClose: () => void }) {
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | 'REMOVED'>('APPROVED');
  const cur =
    typeof p.terms?.fixedPerConversionMinor === 'number'
      ? minorToRupeesInput(String(p.terms.fixedPerConversionMinor))
      : '';
  const [fixed, setFixed] = useState(cur);
  const m = useAction(
    () => decideParticipant(p.id, { decision, ...termsBody(fixed) }),
    [K.campaigns],
    'Decision recorded',
    onClose,
  );
  const bad = fixed.trim() !== '' && (rupeesToMinor(fixed) ?? -1) < 0;
  void c;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Decide: ${p.publisher.displayName}`}
      description={`Current status: ${titleCase(p.status)}`}
    >
      <div className="space-y-4">
        <SelectField
          label="Decision"
          value={decision}
          onChange={(e) => setDecision(e.target.value as typeof decision)}
          options={['APPROVED', 'REJECTED', 'REMOVED'].map((d) => ({
            value: d,
            label: titleCase(d),
          }))}
        />
        {decision !== 'APPROVED' && (
          <Notice tone="warning">
            Any decision other than Approved immediately revokes this participant’s active links.
          </Notice>
        )}
        {decision === 'APPROVED' && (
          <Notice>
            Approval is only possible from Applied or Invited, and the publisher must be Active.
          </Notice>
        )}
        <TermsField value={fixed} onChange={setFixed} />
        <p className="text-xs text-muted">
          Supplying a value replaces the existing terms entirely; leave blank to keep them
          unchanged.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={decision === 'APPROVED' ? 'primary' : 'danger'}
            disabled={bad}
            loading={m.isPending}
            onClick={() => m.mutate(undefined)}
          >
            Record decision
          </Button>
        </div>
      </div>
    </Modal>
  );
}
function ReviewDialog({ s, c, onClose }: { s: ContentSubmission; c: CD; onClose: () => void }) {
  const [verdict, setVerdict] = useState<SubmissionVerdict>('APPROVED');
  const [notes, setNotes] = useState('');
  const m = useAction(
    () => reviewContent(s.id, { verdict, ...(notes.trim() ? { notes: notes.trim() } : {}) }),
    [K.campaigns],
    'Review recorded',
    onClose,
  );
  const needNotes = verdict !== 'APPROVED';
  const fields = Object.entries(s).filter(
    ([k, v]) => !/id$/i.test(k) && v !== null && v !== '' && typeof v !== 'object',
  );
  void c;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Review content submission">
      <div className="space-y-4">
        <dl className="space-y-1 rounded-xl bg-surface-blue p-3 text-sm">
          {fields.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="font-medium">{titleCase(k.replace(/([A-Z])/g, '_$1'))}:</dt>
              <dd className="break-all">{String(v)}</dd>
            </div>
          ))}
        </dl>
        <SelectField
          label="Verdict"
          value={verdict}
          onChange={(e) => setVerdict(e.target.value as SubmissionVerdict)}
          options={['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].map((d) => ({
            value: d,
            label: titleCase(d),
          }))}
        />
        <TextAreaField
          label={needNotes ? 'Notes (required)' : 'Notes (optional)'}
          maxLength={500}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={needNotes && notes.trim().length < 1}
            loading={m.isPending}
            onClick={() => m.mutate(undefined)}
          >
            Submit review
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const LINK_PAGE_SIZE = 25;
function Links({ c }: { c: CD }) {
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'REVOKED'>('');
  const [pageNo, setPageNo] = useState(1);
  const [target, setTarget] = useState<TrackingLinkRow | null>(null);
  const params = { page: pageNo, pageSize: LINK_PAGE_SIZE, ...(status ? { status } : {}) };
  const q = useQuery({
    queryKey: [...K.campaigns, c.id, 'links', params],
    queryFn: () => listCampaignLinks(c.id, params),
    placeholderData: keepPreviousData,
  });
  const m = useAction(
    (id: string) => revokeLink(id),
    [K.campaigns],
    'Link revoked',
    () => setTarget(null),
  );
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm">
          This campaign has <strong>{c._count.links}</strong> tracking link(s).
        </p>
        <SelectField
          label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as '' | 'ACTIVE' | 'REVOKED');
            setPageNo(1);
          }}
          options={[
            { value: '', label: 'All' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'REVOKED', label: 'Revoked' },
          ]}
        />
      </div>
      {q.isLoading ? (
        <PageSpinner />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable<TrackingLinkRow>
            caption="Tracking links"
            rows={q.data?.items}
            rowKey={(r) => r.id}
            empty={<Notice>No tracking links{status ? ' with this status' : ''}.</Notice>}
            columns={[
              {
                key: 'code',
                header: 'Code',
                cell: (r) => <code className="text-xs">{r.code}</code>,
              },
              {
                key: 'p',
                header: 'Publisher',
                cell: (r) => (
                  <div>
                    <Link
                      className="font-medium text-brand hover:underline"
                      to={`/admin/publishers/${r.publisher.id}`}
                    >
                      {r.publisher.name}
                    </Link>
                    <p className="text-xs text-muted">{r.publisher.publicId}</p>
                  </div>
                ),
              },
              { key: 's', header: 'Status', cell: (r) => <StatusBadge status={linkState(r)} /> },
              { key: 'x', header: 'Expires', cell: (r) => formatDate(r.expiresAt) },
              {
                key: 'k',
                header: 'Clicks',
                cell: (r) => (
                  <span title="Valid clicks / all clicks">
                    {r.validClicks} / {r.clicks}
                  </span>
                ),
              },
              { key: 'c', header: 'Created', cell: (r) => formatDate(r.createdAt) },
              {
                key: 'a',
                header: '',
                cell: (r) =>
                  canRevokeLink(r) ? (
                    <Can perm="campaigns:participants">
                      <Button size="sm" variant="danger" onClick={() => setTarget(r)}>
                        Revoke
                      </Button>
                    </Can>
                  ) : null,
              },
            ]}
          />
          {q.data && (
            <Pagination
              page={pageNo}
              pageSize={LINK_PAGE_SIZE}
              total={q.data.total}
              onPage={setPageNo}
            />
          )}
        </>
      )}
      <p className="text-xs text-muted">
        Clicks show valid / all recorded clicks (suspected bots are counted only in the second
        figure). Revoking all of a participant’s links is also possible by changing their decision
        to Rejected or Removed.
      </p>
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Revoke this link?"
        danger
        confirmLabel="Revoke"
        loading={m.isPending}
        body={
          target
            ? `Link ${target.code} (${target.publisher.name}) will stop resolving. Revocation is permanent.`
            : ''
        }
        onConfirm={() => target && m.mutate(target.id)}
      />
    </Card>
  );
}
