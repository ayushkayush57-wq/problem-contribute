import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, CircleHelp, MinusCircle, XCircle } from 'lucide-react';
import * as Tabs from '@radix-ui/react-tabs';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextField } from '@/components/ui/primitives';
import {
  ConfirmDialog,
  DetailGrid,
  Field as DField,
  PageHeader,
  StatusBadge,
} from '@/components/admin/kit';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate, formatPaise } from '@/lib/formatting';
import { Notice, useAction } from '@/features/admin-growth/ui';
import type { QueryKey } from '@tanstack/react-query';
import {
  createRule,
  deleteRule,
  diffRules,
  eligAdminKeys,
  getRule,
  listRules,
  retireRule,
  sandbox,
  submitRule,
  updateRule,
  type RuleVersion,
  type SandboxResult,
} from './api';
import {
  formToRule,
  RULE_FIELDS,
  ruleToForm,
  SECTIONS,
  type FormValues,
  type RuleField,
} from './ruleForm';

/** useAction for mutations without arguments, so callers can write mutate() without a placeholder. */
function useVoidAction<R>(
  fn: () => Promise<R>,
  invalidate: QueryKey[],
  success: string | ((r: R) => string),
  onDone?: (r: R) => void,
) {
  return useAction<void, R>(fn, invalidate, success, onDone);
}

const input =
  'w-full rounded-xl border border-line bg-surface px-3.5 h-11 text-sm text-ink placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/20 outline-none disabled:bg-surface-blue aria-[invalid=true]:border-danger';
const tabCls =
  'min-h-11 border-b-2 border-transparent px-4 text-sm font-semibold text-muted data-[state=active]:border-brand data-[state=active]:text-ink';

function RuleFieldInput({
  f,
  value,
  error,
  disabled,
  onChange,
}: {
  f: RuleField;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const id = `rf-${f.path}`;
  const hint = f.hint ? `${id}-hint` : undefined;
  const common = {
    id,
    disabled,
    'aria-invalid': !!error,
    'aria-describedby': [error ? `${id}-err` : '', hint ?? ''].join(' ').trim() || undefined,
  };
  if (f.kind === 'multi') {
    const sel = new Set(
      value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    return (
      <fieldset className="space-y-1.5" disabled={disabled}>
        <legend className="text-sm font-medium text-ink">{f.label}</legend>
        <div className="flex flex-wrap gap-2">
          {f.options!.map((o) => (
            <label
              key={o.value}
              className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm ${sel.has(o.value) ? 'border-brand bg-surface-blue font-semibold' : 'border-line'}`}
            >
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-brand)]"
                checked={sel.has(o.value)}
                onChange={(e) => {
                  const n = new Set(sel);
                  if (e.target.checked) n.add(o.value);
                  else n.delete(o.value);
                  onChange([...n].join(', '));
                }}
              />
              {o.label}
            </label>
          ))}
        </div>
        {f.hint && (
          <p id={hint} className="text-xs text-muted">
            {f.hint}
          </p>
        )}
      </fieldset>
    );
  }
  if (f.kind === 'bool') {
    return (
      <div className="space-y-1.5">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-ink">
          <input
            {...common}
            type="checkbox"
            className="size-4 accent-[var(--color-brand)]"
            checked={value === 'true'}
            onChange={(e) => onChange(e.target.checked ? 'true' : '')}
          />
          {f.label}
        </label>
        {f.hint && (
          <p id={hint} className="text-xs text-muted">
            {f.hint}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {f.label}
      </label>
      <input
        {...common}
        type="text"
        inputMode={
          f.kind === 'int' || f.kind === 'percent' || f.kind === 'rupees' ? 'decimal' : undefined
        }
        className={input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {f.hint && (
        <p id={hint} className="text-xs text-muted">
          {f.hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

const ICON = { pass: CheckCircle2, fail: XCircle, unknown: CircleHelp, near: MinusCircle } as const;
const TONE = {
  pass: 'text-success',
  fail: 'text-danger',
  unknown: 'text-warning',
  near: 'text-warning',
} as const;
const LABEL = {
  pass: 'Met',
  fail: 'Not met',
  unknown: 'Needs more information',
  near: 'Close or adjusted',
} as const;

interface Sample {
  dob: string;
  pincode: string;
  city: string;
  employmentType: string;
  income: string;
  existing: string;
  amount: string;
  tenure: string;
  experience: string;
  score: string;
  property: string;
  employer: string;
}

function Sandbox({
  rule,
  productId,
  errors,
}: {
  rule: Record<string, unknown>;
  productId: string;
  errors: number;
}) {
  const [p, setP] = useState<Sample>({
    dob: '1990-05-10',
    pincode: '560001',
    city: 'Bengaluru',
    employmentType: 'SALARIED',
    income: '80000',
    existing: '0',
    amount: '500000',
    tenure: '36',
    experience: '48',
    score: '',
    property: '',
    employer: '',
  });
  const [res, setRes] = useState<SandboxResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setP((s) => ({ ...s, [k]: e.target.value }));
  const run = useVoidAction(
    async () => {
      setErr(null);
      const n = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(/,/g, '')));
      const paise = (s: string) => {
        const v = n(s);
        return v === undefined ? undefined : Math.round(v * 100);
      };
      const profile = Object.fromEntries(
        Object.entries({
          categoryKey: 'personal_loan',
          dob: p.dob,
          pincode: p.pincode,
          city: p.city || undefined,
          employmentType: p.employmentType,
          netMonthlyIncomeMinor: paise(p.income),
          existingEmiMinor: paise(p.existing) ?? 0,
          amountMinor: paise(p.amount),
          tenureMonths: n(p.tenure),
          workExperienceMonths: n(p.experience),
          creditScore: n(p.score),
          propertyValueMinor: paise(p.property),
          employerCategory: p.employer || undefined,
        }).filter(([, v]) => v !== undefined),
      );
      return sandbox({ rule, productId, profile });
    },
    [],
    'Evaluated',
    (r) => setRes(r),
  );
  return (
    <div className="space-y-4">
      <Notice>
        Evaluates a sample applicant against the rule as it is in the editor right now (even if
        unsaved), together with this product&rsquo;s pricing. Nothing is stored and no applicant
        data is used.
      </Notice>
      {errors > 0 && (
        <Notice tone="warning">
          The form has {errors} invalid {errors === 1 ? 'field' : 'fields'}; the sandbox uses the
          valid ones only.
        </Notice>
      )}
      <form
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        <TextField label="Date of birth" type="date" value={p.dob} onChange={set('dob')} required />
        <TextField
          label="Pincode"
          value={p.pincode}
          onChange={set('pincode')}
          maxLength={6}
          required
        />
        <TextField label="City" value={p.city} onChange={set('city')} />
        <SelectField
          label="Employment"
          value={p.employmentType}
          onChange={set('employmentType')}
          options={[
            { value: 'SALARIED', label: 'Salaried' },
            { value: 'SELF_EMPLOYED_PROFESSIONAL', label: 'Self-employed professional' },
            { value: 'SELF_EMPLOYED_BUSINESS', label: 'Self-employed business' },
          ]}
        />
        <TextField
          label="Net monthly income (₹)"
          value={p.income}
          onChange={set('income')}
          inputMode="decimal"
        />
        <TextField
          label="Existing EMIs a month (₹)"
          value={p.existing}
          onChange={set('existing')}
          inputMode="decimal"
        />
        <TextField
          label="Loan amount (₹)"
          value={p.amount}
          onChange={set('amount')}
          inputMode="decimal"
        />
        <TextField
          label="Tenure (months)"
          value={p.tenure}
          onChange={set('tenure')}
          inputMode="numeric"
        />
        <TextField
          label="Work experience (months)"
          value={p.experience}
          onChange={set('experience')}
          inputMode="numeric"
        />
        <TextField
          label="Credit score (optional)"
          value={p.score}
          onChange={set('score')}
          inputMode="numeric"
        />
        <TextField
          label="Property value (₹, optional)"
          value={p.property}
          onChange={set('property')}
          inputMode="decimal"
        />
        <TextField
          label="Employer category (optional)"
          value={p.employer}
          onChange={set('employer')}
          hint="GOVT, MNC, LISTED…"
        />
        <div className="sm:col-span-2 lg:col-span-3">
          <Button type="submit" loading={run.isPending}>
            Evaluate
          </Button>
        </div>
      </form>
      {err && <Notice tone="danger">{err}</Notice>}
      {res && (
        <Card className="space-y-3 p-5" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={res.offer.verdict} />
            <span className="text-sm text-muted">
              {res.offer.amount?.indicativeMinor
                ? `Indicative ${formatPaise(res.offer.amount.indicativeMinor)} · EMI ${formatPaise(res.offer.emiMinor)} · ${res.offer.tenureMonths} months`
                : 'No amount computed (product has no loan terms)'}
            </span>
          </div>
          <ul className="space-y-1.5 text-sm">
            {res.offer.reasons.map((r) => {
              const I = ICON[r.status];
              return (
                <li key={r.code + r.message} className="flex gap-2">
                  <I className={`mt-0.5 size-4 shrink-0 ${TONE[r.status]}`} aria-hidden />
                  <span>
                    <span className="sr-only">{LABEL[r.status]}: </span>
                    {r.message}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}

function DiffTab({ rule, versions }: { rule: RuleVersion; versions: RuleVersion[] }) {
  const others = versions.filter((v) => v.id !== rule.id).sort((a, b) => b.version - a.version);
  const [pick, setPick] = useState('');
  // default: the nearest earlier version, which is what a new draft was derived from
  const against = pick || others.find((v) => v.version < rule.version)?.id || others[0]?.id || '';
  const q = useQuery({
    queryKey: eligAdminKeys.diff(rule.id, against),
    queryFn: () => diffRules(rule.id, against),
    enabled: !!against,
  });
  if (!others.length)
    return (
      <p className="text-sm text-muted">
        This is the only version of this product&rsquo;s rule, so there is nothing to compare
        against.
      </p>
    );
  const show = (v: unknown) => (v === undefined ? '—' : JSON.stringify(v));
  return (
    <div className="space-y-4">
      <SelectField
        label={`Compare v${rule.version} with`}
        value={against}
        onChange={(e) => setPick(e.target.value)}
        options={others.map((v) => ({
          value: v.id,
          label: `v${v.version} (${v.status.toLowerCase()})`,
        }))}
      />
      {q.isLoading ? (
        <PageSpinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
      ) : !q.data?.changes.length ? (
        <p className="text-sm text-muted">No differences.</p>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <caption className="sr-only">Differences between versions</caption>
            <thead>
              <tr>
                <th scope="col" className="px-4 py-2">
                  Field
                </th>
                <th scope="col" className="px-4 py-2">
                  Change
                </th>
                <th scope="col" className="px-4 py-2">
                  v{q.data.from.version}
                </th>
                <th scope="col" className="px-4 py-2">
                  v{q.data.to.version}
                </th>
              </tr>
            </thead>
            <tbody>
              {q.data.changes.map((c) => (
                <tr key={c.path} className="border-t border-line">
                  <td className="px-4 py-2 font-mono text-xs">{c.path}</td>
                  <td className="px-4 py-2">
                    <StatusBadge
                      status={
                        c.change === 'added'
                          ? 'ADDED'
                          : c.change === 'removed'
                            ? 'REMOVED'
                            : 'CHANGED'
                      }
                    />
                  </td>
                  <td className="px-4 py-2 font-mono text-xs">{show(c.before)}</td>
                  <td className="px-4 py-2 font-mono text-xs">{show(c.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

export default function RuleEditor() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: eligAdminKeys.rule(id), queryFn: () => getRule(id) });
  const versions = useQuery({
    queryKey: eligAdminKeys.versions(q.data?.productId ?? ''),
    queryFn: async () => (await listRules({ productId: q.data!.productId, pageSize: 100 })).items,
    enabled: !!q.data,
  });
  if (q.isLoading) return <PageSpinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  // keyed by id + status + pending approval: a state change re-initialises the form; a plain save keeps the editor (and its tab) as is
  return (
    <EditorBody
      key={`${q.data.id}:${q.data.status}:${q.data.pendingApproval?.id ?? ''}`}
      r={q.data}
      versions={versions}
    />
  );
}

function EditorBody({
  r,
  versions,
}: {
  r: RuleVersion;
  versions: { data?: RuleVersion[]; isLoading: boolean };
}) {
  const id = r.id;
  const nav = useNavigate();
  const { can } = useAuth();
  const [values, setValues] = useState<FormValues>(() => ruleToForm(r.rule));
  const [jsonText, setJsonText] = useState(() => JSON.stringify(r.rule, null, 2));
  const [jsonErr, setJsonErr] = useState<string | null>(null);
  const [tab, setTab] = useState('form');
  const [serverErr, setServerErr] = useState<string[] | null>(null);
  const [confirm, setConfirm] = useState<'submit' | 'delete' | 'retire' | null>(null);

  const built = useMemo(() => formToRule(values), [values]);
  const editable = r.status === 'DRAFT' && !r.pendingApproval && can('eligibility:rules_manage');

  const onErr = (e: unknown) => {
    const m = e as { validationMessages?: string[]; message?: string };
    setServerErr(
      m.validationMessages?.length ? m.validationMessages : [m.message ?? 'Request failed'],
    );
  };
  const keys = [eligAdminKeys.rules, ['admin', 'elig']];
  const save = useVoidAction(
    () => updateRule(id, { rule: tab === 'json' ? JSON.parse(jsonText) : built.rule }),
    keys,
    'Draft saved',
    () => setServerErr(null),
  );
  const submit = useVoidAction(() => submitRule(id), keys, 'Submitted for approval');
  const remove = useVoidAction(
    () => deleteRule(id),
    keys,
    'Draft deleted',
    () => nav('/admin/eligibility'),
  );
  const retire = useVoidAction(() => retireRule(id), keys, 'Retirement submitted for approval');
  const copy = useVoidAction(
    () =>
      createRule(r.productId, {
        cloneFromId: r.id,
        rule: tab === 'json' ? JSON.parse(jsonText) : built.rule,
      }),
    keys,
    'New draft created',
    (n) => nav(`/admin/eligibility/${n.id}`),
  );

  const errCount = Object.keys(built.errors).length;
  const toForm = () => {
    try {
      setValues(ruleToForm(JSON.parse(jsonText)));
      setJsonErr(null);
      setTab('form');
    } catch {
      setJsonErr('This is not valid JSON.');
    }
  };
  const toJson = (t: string) => {
    if (t === 'json') setJsonText(JSON.stringify(built.rule, null, 2));
    setTab(t);
  };
  const currentRule = (): Record<string, unknown> => {
    if (tab === 'json') {
      try {
        return JSON.parse(jsonText) as Record<string, unknown>;
      } catch {
        return built.rule;
      }
    }
    return built.rule;
  };

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Eligibility rules', to: '/admin/eligibility' },
          { label: `${r.product.name} v${r.version}` },
        ]}
        title={`${r.product.name}: rule v${r.version}`}
        description="Criteria this product applies to applicants. Missing fields mean no restriction."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {editable && (
              <Button
                onClick={() => {
                  setServerErr(null);
                  save.mutate(undefined, { onError: onErr });
                }}
                loading={save.isPending}
                disabled={tab === 'form' && errCount > 0}
              >
                Save draft
              </Button>
            )}
            {editable && can('eligibility:rules_manage') && (
              <Button variant="accent" onClick={() => setConfirm('submit')}>
                Submit for approval
              </Button>
            )}
            {editable && (
              <Button variant="danger" onClick={() => setConfirm('delete')}>
                Delete draft
              </Button>
            )}
            {r.status === 'ACTIVE' && can('eligibility:rules_manage') && !r.pendingApproval && (
              <Button variant="outline" onClick={() => setConfirm('retire')}>
                Retire
              </Button>
            )}
            {r.status !== 'DRAFT' && can('eligibility:rules_manage') && (
              <Button
                variant="outline"
                onClick={() => copy.mutate(undefined, { onError: onErr })}
                loading={copy.isPending}
              >
                New version from this
              </Button>
            )}
          </div>
        }
      />

      <Card className="mb-4 p-5">
        <DetailGrid>
          <DField label="Status">
            <StatusBadge status={r.status} />
          </DField>
          <DField label="Product">
            <Link className="text-brand hover:underline" to={`/admin/products/${r.product.id}`}>
              {r.product.name}
            </Link>
          </DField>
          <DField label="Effective from">{formatDate(r.effectiveFrom, true)}</DField>
          <DField label="Approved">{r.approvedAt ? formatDate(r.approvedAt, true) : '—'}</DField>
          <DField label="Last updated">{formatDate(r.updatedAt, true)}</DField>
          <DField label="Approval">
            {r.pendingApproval ? (
              <Link
                className="text-warning underline"
                to={`/admin/approvals/${r.pendingApproval.id}`}
              >
                Awaiting a different approver
              </Link>
            ) : (
              '—'
            )}
          </DField>
        </DetailGrid>
      </Card>

      {r.status !== 'DRAFT' && (
        <div className="mb-4">
          <Notice title="This version is frozen">
            {r.status === 'ACTIVE'
              ? 'It is in use. Create a new version to change it; the old one is retired when the new one is approved.'
              : 'It was retired and is kept for audit and replay of past decisions.'}
          </Notice>
        </div>
      )}
      {r.pendingApproval && r.status === 'DRAFT' && (
        <div className="mb-4">
          <Notice tone="warning">
            Waiting for approval. The draft is locked; cancel the request in Approvals to edit it.
          </Notice>
        </div>
      )}
      {serverErr && (
        <div className="mb-4">
          <Notice tone="danger" title="The server rejected this rule">
            <ul className="list-disc pl-5">
              {serverErr.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </Notice>
        </div>
      )}

      <Tabs.Root value={tab} onValueChange={toJson}>
        <Tabs.List className="mb-4 flex flex-wrap border-b border-line" aria-label="Rule views">
          <Tabs.Trigger value="form" className={tabCls}>
            Form
          </Tabs.Trigger>
          <Tabs.Trigger value="json" className={tabCls}>
            JSON
          </Tabs.Trigger>
          <Tabs.Trigger value="sandbox" className={tabCls}>
            Test sandbox
          </Tabs.Trigger>
          <Tabs.Trigger value="diff" className={tabCls}>
            Compare versions
          </Tabs.Trigger>
          <Tabs.Trigger value="history" className={tabCls}>
            Versions
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="form" className="space-y-6">
          {errCount > 0 && (
            <Notice
              tone="warning"
              title={`${errCount} ${errCount === 1 ? 'field needs' : 'fields need'} attention`}
            >
              {Object.entries(built.errors).map(([p, m]) => (
                <span key={p} className="mr-3">
                  {RULE_FIELDS.find((f) => f.path === p)?.label}: {m}.
                </span>
              ))}
            </Notice>
          )}
          {SECTIONS.map((s) => (
            <Card key={s} className="p-5">
              <h2 className="mb-4 text-base font-bold">{s}</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {RULE_FIELDS.filter((f) => f.section === s).map((f) => (
                  <RuleFieldInput
                    key={f.path}
                    f={f}
                    value={values[f.path] ?? ''}
                    error={built.errors[f.path]}
                    disabled={!editable}
                    onChange={(v) => setValues((x) => ({ ...x, [f.path]: v }))}
                  />
                ))}
              </div>
            </Card>
          ))}
        </Tabs.Content>

        <Tabs.Content value="json" className="space-y-3">
          <Notice>
            Advanced: the same document as the form (format v1). The server validates it strictly:
            unknown keys are refused.
          </Notice>
          <label className="block text-sm font-medium text-ink" htmlFor="rule-json">
            Rule JSON
          </label>
          <textarea
            id="rule-json"
            className="h-96 w-full rounded-xl border border-line bg-surface p-3 font-mono text-xs"
            value={jsonText}
            readOnly={!editable}
            spellCheck={false}
            onChange={(e) => setJsonText(e.target.value)}
            aria-describedby={jsonErr ? 'json-err' : undefined}
            aria-invalid={!!jsonErr}
          />
          {jsonErr && (
            <p id="json-err" role="alert" className="text-sm text-danger">
              {jsonErr}
            </p>
          )}
          {editable && (
            <Button variant="outline" onClick={toForm}>
              Apply to form
            </Button>
          )}
        </Tabs.Content>

        <Tabs.Content value="sandbox">
          <Sandbox rule={currentRule()} productId={r.productId} errors={errCount} />
        </Tabs.Content>
        <Tabs.Content value="diff">
          <DiffTab rule={r} versions={versions.data ?? []} />
        </Tabs.Content>
        <Tabs.Content value="history">
          {versions.isLoading ? (
            <PageSpinner />
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {(versions.data ?? [])
                .sort((a, b) => b.version - a.version)
                .map((v) => (
                  <li
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
                  >
                    <span>
                      <Link
                        className="font-semibold text-brand hover:underline"
                        to={`/admin/eligibility/${v.id}`}
                      >
                        v{v.version}
                      </Link>{' '}
                      <StatusBadge status={v.status} />{' '}
                      {v.id === r.id && <span className="text-xs text-muted">(viewing)</span>}
                    </span>
                    <span className="text-muted">
                      {v.note ?? ''}{' '}
                      {v.approvedAt
                        ? `approved ${formatDate(v.approvedAt)}`
                        : `updated ${formatDate(v.updatedAt)}`}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </Tabs.Content>
      </Tabs.Root>

      <ConfirmDialog
        open={confirm === 'submit'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Submit for approval"
        confirmLabel="Submit"
        loading={submit.isPending}
        body="A different person with the approval permission must approve this version in Approvals. Once approved it becomes active, replaces the current active version for this product and can never be edited. Save your changes first."
        onConfirm={() =>
          submit.mutate(undefined, { onSuccess: () => setConfirm(null), onError: onErr })
        }
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this draft"
        danger
        confirmLabel="Delete"
        loading={remove.isPending}
        body="The draft is removed permanently. Approved and retired versions can never be deleted."
        onConfirm={() => remove.mutate()}
      />
      <ConfirmDialog
        open={confirm === 'retire'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Retire this version"
        confirmLabel="Request retirement"
        loading={retire.isPending}
        body="A different approver must confirm. After retirement the product is evaluated from its catalogue fields until a new version is approved."
        onConfirm={() => retire.mutate(undefined, { onSuccess: () => setConfirm(null) })}
      />
    </>
  );
}
