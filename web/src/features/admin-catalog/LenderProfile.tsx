import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { DetailGrid, Field } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { formatBps, formatDate } from '@/lib/formatting';
import { percentToBps } from './convert';
import { deleteInsurerStat, listInsurerStats, qk, updatePartner, upsertInsurerStat } from './api';
import { mapServerMessages, messagesOf } from './server-errors';
import { ErrorList, FormGrid, Note, Section, useAction } from './ui';
import type { LenderKind, PartnerDetail } from './types';

const KINDS: LenderKind[] = ['BANK', 'NBFC', 'HFC', 'FINTECH', 'INSURER', 'OTHER'];
const s = (v: string | null | undefined) => v ?? '';
const nullable = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/** Public lender profile: licence, grievance officer, customer care, sourced rating. Shown on product pages only when supplied. */
export function LenderProfileSection({ p }: { p: PartnerDetail }) {
  const [edit, setEdit] = useState(false);
  const rating =
    p.ratingValue !== null && p.ratingValue !== undefined
      ? `${Number(p.ratingValue).toFixed(1)} / 5${p.ratingCount ? ` from ${p.ratingCount}` : ''} (${p.ratingSource ?? 'source missing'}${p.ratingAsOf ? `, as of ${formatDate(p.ratingAsOf)}` : ''})`
      : null;
  const none = <span className="text-muted">Not supplied</span>;
  return (
    <Section
      title="Public lender profile"
      hint="Shown to customers on product pages. Leave anything you cannot source empty: customers see 'not supplied', never a guess."
      actions={
        p.status !== 'ARCHIVED' && (
          <Can perm="partners:edit">
            <Button size="sm" variant="outline" onClick={() => setEdit(true)}>
              Edit lender profile
            </Button>
          </Can>
        )
      }
    >
      <DetailGrid>
        <Field label="Kind">{p.lenderKind ?? none}</Field>
        <Field label="RBI licence number">{p.rbiLicenceNo ?? none}</Field>
        <Field label="IRDAI registration">{p.irdaiRegNo ?? none}</Field>
        <Field label="Website">{p.websiteUrl ?? none}</Field>
        <Field label="Cities">{p.cities?.length ? p.cities.join(', ') : none}</Field>
        <Field label="Grievance officer">
          {p.grievanceOfficerName
            ? `${p.grievanceOfficerName}${p.grievanceOfficerEmail ? `, ${p.grievanceOfficerEmail}` : ''}${p.grievanceOfficerPhone ? `, ${p.grievanceOfficerPhone}` : ''}`
            : none}
        </Field>
        <Field label="Customer care">
          {p.customerCarePhone || p.customerCareEmail || p.customerCareUrl
            ? [p.customerCarePhone, p.customerCareEmail, p.customerCareUrl]
                .filter(Boolean)
                .join(', ')
            : none}
        </Field>
        <Field label="Rating (with source)">{rating ?? none}</Field>
        <Field label="Description">{p.description ?? none}</Field>
      </DetailGrid>
      {edit && <LenderProfileModal p={p} onClose={() => setEdit(false)} />}
    </Section>
  );
}

function LenderProfileModal({ p, onClose }: { p: PartnerDetail; onClose: () => void }) {
  const [v, setV] = useState({
    lenderKind: p.lenderKind ?? '',
    rbiLicenceNo: s(p.rbiLicenceNo),
    irdaiRegNo: s(p.irdaiRegNo),
    websiteUrl: s(p.websiteUrl),
    description: s(p.description),
    cities: (p.cities ?? []).join(', '),
    grievanceOfficerName: s(p.grievanceOfficerName),
    grievanceOfficerEmail: s(p.grievanceOfficerEmail),
    grievanceOfficerPhone: s(p.grievanceOfficerPhone),
    customerCarePhone: s(p.customerCarePhone),
    customerCareEmail: s(p.customerCareEmail),
    customerCareUrl: s(p.customerCareUrl),
    ratingValue:
      p.ratingValue !== null && p.ratingValue !== undefined ? String(Number(p.ratingValue)) : '',
    ratingCount: p.ratingCount != null ? String(p.ratingCount) : '',
    ratingSource: s(p.ratingSource),
    ratingAsOf: p.ratingAsOf ? p.ratingAsOf.slice(0, 10) : '',
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const set = (k: keyof typeof v, x: string) => setV((o) => ({ ...o, [k]: x }));
  const save = useAction((b: Record<string, unknown>) => updatePartner(p.id, b), {
    silent: true,
    invalidate: [qk.partner(p.id), qk.partners],
    success: 'Lender profile saved',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.websiteUrl && !/^https:\/\/\S+\.\S+$/i.test(v.websiteUrl))
      e.websiteUrl = 'Must be an https:// URL';
    if (v.customerCareUrl && !/^https:\/\/\S+\.\S+$/i.test(v.customerCareUrl))
      e.customerCareUrl = 'Must be an https:// URL';
    if (v.grievanceOfficerEmail && !/^\S+@\S+\.\S+$/.test(v.grievanceOfficerEmail))
      e.grievanceOfficerEmail = 'Invalid email';
    if (v.customerCareEmail && !/^\S+@\S+\.\S+$/.test(v.customerCareEmail))
      e.customerCareEmail = 'Invalid email';
    const stars = v.ratingValue.trim() === '' ? null : Number(v.ratingValue);
    if (stars !== null && (Number.isNaN(stars) || stars < 0 || stars > 5))
      e.ratingValue = 'A number from 0 to 5';
    if (stars !== null && (!v.ratingSource.trim() || !v.ratingAsOf))
      e.ratingSource = 'A rating needs its source and date';
    const count = v.ratingCount.trim() === '' ? null : Number(v.ratingCount);
    if (count !== null && (!Number.isInteger(count) || count < 0)) e.ratingCount = 'A whole number';
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    const cities = v.cities
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    save.mutate(
      {
        lenderKind: v.lenderKind || null,
        rbiLicenceNo: nullable(v.rbiLicenceNo),
        irdaiRegNo: nullable(v.irdaiRegNo),
        websiteUrl: nullable(v.websiteUrl),
        description: nullable(v.description),
        cities,
        grievanceOfficerName: nullable(v.grievanceOfficerName),
        grievanceOfficerEmail: nullable(v.grievanceOfficerEmail),
        grievanceOfficerPhone: nullable(v.grievanceOfficerPhone),
        customerCarePhone: nullable(v.customerCarePhone),
        customerCareEmail: nullable(v.customerCareEmail),
        customerCareUrl: nullable(v.customerCareUrl),
        ratingValue: stars,
        ratingCount: count,
        ratingSource: nullable(v.ratingSource),
        ratingAsOf: v.ratingAsOf ? new Date(v.ratingAsOf).toISOString() : null,
      },
      {
        onError: (err) => {
          const m = mapServerMessages(messagesOf(err));
          setErrs(m.fields);
          setGen(m.general);
        },
      },
    );
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Edit lender profile"
      className="max-h-[90vh] max-w-3xl overflow-y-auto"
    >
      <div className="space-y-4">
        <ErrorList items={gen} />
        <FormGrid>
          <SelectField
            label="Kind"
            value={v.lenderKind}
            onChange={(e) => set('lenderKind', e.target.value)}
            placeholder="Not supplied"
            options={KINDS.map((k) => ({ value: k, label: k }))}
          />
          <TextField
            label="RBI licence number"
            value={v.rbiLicenceNo}
            onChange={(e) => set('rbiLicenceNo', e.target.value)}
            error={errs.rbiLicenceNo}
          />
          <TextField
            label="IRDAI registration number"
            value={v.irdaiRegNo}
            onChange={(e) => set('irdaiRegNo', e.target.value)}
            error={errs.irdaiRegNo}
          />
          <TextField
            label="Website"
            type="url"
            value={v.websiteUrl}
            onChange={(e) => set('websiteUrl', e.target.value)}
            error={errs.websiteUrl}
            placeholder="https://…"
          />
        </FormGrid>
        <TextAreaField
          label="Description"
          rows={3}
          value={v.description}
          onChange={(e) => set('description', e.target.value)}
          error={errs.description}
        />
        <TextField
          label="Cities served"
          value={v.cities}
          onChange={(e) => set('cities', e.target.value)}
          error={errs.cities}
          hint="Comma-separated"
        />
        <FormGrid cols={3}>
          <TextField
            label="Grievance officer name"
            value={v.grievanceOfficerName}
            onChange={(e) => set('grievanceOfficerName', e.target.value)}
            error={errs.grievanceOfficerName}
          />
          <TextField
            label="Grievance officer email"
            type="email"
            value={v.grievanceOfficerEmail}
            onChange={(e) => set('grievanceOfficerEmail', e.target.value)}
            error={errs.grievanceOfficerEmail}
          />
          <TextField
            label="Grievance officer phone"
            value={v.grievanceOfficerPhone}
            onChange={(e) => set('grievanceOfficerPhone', e.target.value)}
            error={errs.grievanceOfficerPhone}
          />
          <TextField
            label="Customer care phone"
            value={v.customerCarePhone}
            onChange={(e) => set('customerCarePhone', e.target.value)}
            error={errs.customerCarePhone}
          />
          <TextField
            label="Customer care email"
            type="email"
            value={v.customerCareEmail}
            onChange={(e) => set('customerCareEmail', e.target.value)}
            error={errs.customerCareEmail}
          />
          <TextField
            label="Customer care URL"
            type="url"
            value={v.customerCareUrl}
            onChange={(e) => set('customerCareUrl', e.target.value)}
            error={errs.customerCareUrl}
          />
        </FormGrid>
        <fieldset className="rounded-xl border border-line p-3">
          <legend className="px-1 text-sm font-medium text-ink">
            Rating (only with a source and date)
          </legend>
          <FormGrid cols={3}>
            <TextField
              label="Rating (0 to 5)"
              inputMode="decimal"
              value={v.ratingValue}
              onChange={(e) => set('ratingValue', e.target.value)}
              error={errs.ratingValue}
            />
            <TextField
              label="Number of ratings"
              inputMode="numeric"
              value={v.ratingCount}
              onChange={(e) => set('ratingCount', e.target.value)}
              error={errs.ratingCount}
            />
            <TextField
              label="Rating as of"
              type="date"
              value={v.ratingAsOf}
              onChange={(e) => set('ratingAsOf', e.target.value)}
              error={errs.ratingAsOf}
            />
            <TextField
              label="Rating source"
              wrapperClassName="sm:col-span-3"
              value={v.ratingSource}
              onChange={(e) => set('ratingSource', e.target.value)}
              error={errs.ratingSource}
            />
          </FormGrid>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Save lender profile
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Insurer-level claim figures. Each row keeps its financial year and source: a CSR is never shown without them. */
export function InsurerStatsSection({ p }: { p: PartnerDetail }) {
  const q = useQuery({ queryKey: qk.insurerStats(p.id), queryFn: () => listInsurerStats(p.id) });
  const [open, setOpen] = useState(false);
  const del = useAction((id: string) => deleteInsurerStat(id), {
    invalidate: [qk.insurerStats(p.id)],
    success: 'Row removed',
  });
  return (
    <Section
      title="Claim settlement ratio and solvency"
      hint="One row per financial year and source (an IRDAI annual report, the insurer's public disclosure...). Shown on plan pages with year and source."
      actions={
        <Can perm="partners:edit">
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Add or update a row
          </Button>
        </Can>
      }
    >
      {q.isPending ? (
        <p className="text-sm text-muted" role="status">
          Loading…
        </p>
      ) : q.error ? (
        <ErrorList items={messagesOf(q.error)} />
      ) : q.data.length === 0 ? (
        <p className="text-sm text-muted">No claim figures on file. Plans show "not supplied".</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">Insurer statistics</caption>
            <thead>
              <tr className="text-xs text-muted">
                <th scope="col" className="py-1 pr-3">
                  Year
                </th>
                <th scope="col" className="pr-3">
                  CSR individual
                </th>
                <th scope="col" className="pr-3">
                  CSR group
                </th>
                <th scope="col" className="pr-3">
                  Incurred claim ratio
                </th>
                <th scope="col" className="pr-3">
                  Solvency
                </th>
                <th scope="col" className="pr-3">
                  Source
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {q.data.map((r) => (
                <tr key={r.id}>
                  <td className="py-1.5 pr-3">
                    FY {r.year}-{String((r.year + 1) % 100).padStart(2, '0')}
                  </td>
                  <td className="pr-3">
                    {r.csrIndividualBps !== null ? formatBps(r.csrIndividualBps) : '—'}
                  </td>
                  <td className="pr-3">
                    {r.csrGroupBps !== null ? formatBps(r.csrGroupBps) : '—'}
                  </td>
                  <td className="pr-3">{r.icrBps !== null ? formatBps(r.icrBps) : '—'}</td>
                  <td className="pr-3">
                    {r.solvencyRatioBps !== null ? formatBps(r.solvencyRatioBps) : '—'}
                  </td>
                  <td className="pr-3">{r.source}</td>
                  <td>
                    <Can perm="partners:edit">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => del.mutate(r.id)}
                      >
                        <Trash2 className="size-4" />
                        <span className="sr-only">Remove row for {r.year}</span>
                      </Button>
                    </Can>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <StatModal partnerId={p.id} onClose={() => setOpen(false)} />}
    </Section>
  );
}

function StatModal({ partnerId, onClose }: { partnerId: string; onClose: () => void }) {
  const [v, setV] = useState({
    year: String(new Date().getFullYear() - 1),
    csrIndividual: '',
    csrGroup: '',
    icr: '',
    solvency: '',
    source: '',
    sourceUrl: '',
    verifiedAt: '',
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const set = (k: keyof typeof v, x: string) => setV((o) => ({ ...o, [k]: x }));
  const save = useAction((b: Record<string, unknown>) => upsertInsurerStat(partnerId, b), {
    silent: true,
    invalidate: [qk.insurerStats(partnerId)],
    success: 'Saved',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Record<string, string> = {};
    const year = Number(v.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100)
      e.year = 'Financial year start, e.g. 2024 for FY 2024-25';
    const bps = (k: string, raw: string, max: number): number | undefined => {
      const x = percentToBps(raw);
      if (x === null) return undefined;
      if (Number.isNaN(x) || x > max) {
        e[k] = 'Percent with up to 2 decimals';
        return undefined;
      }
      return x;
    };
    const csrIndividualBps = bps('csrIndividual', v.csrIndividual, 10000);
    const csrGroupBps = bps('csrGroup', v.csrGroup, 10000);
    const icrBps = bps('icr', v.icr, 100000);
    const solvencyRatioBps = bps('solvency', v.solvency, 100000);
    if (v.source.trim().length < 3) e.source = 'The source is required';
    if (v.sourceUrl && !/^https:\/\/\S+\.\S+$/i.test(v.sourceUrl))
      e.sourceUrl = 'Must be an https:// URL';
    if (
      csrIndividualBps === undefined &&
      csrGroupBps === undefined &&
      icrBps === undefined &&
      solvencyRatioBps === undefined &&
      !Object.keys(e).length
    )
      e.csrIndividual = 'Enter at least one figure';
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    save.mutate(
      {
        year,
        csrIndividualBps,
        csrGroupBps,
        icrBps,
        solvencyRatioBps,
        source: v.source.trim(),
        ...(v.sourceUrl ? { sourceUrl: v.sourceUrl } : {}),
        ...(v.verifiedAt ? { verifiedAt: new Date(v.verifiedAt).toISOString() } : {}),
      },
      {
        onError: (err) => {
          const m = mapServerMessages(messagesOf(err));
          setErrs(m.fields);
          setGen(m.general);
        },
      },
    );
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Claim figures"
      description="Saving the same year and source again replaces that row."
      className="max-w-2xl"
    >
      <div className="space-y-4">
        <ErrorList items={gen} />
        <FormGrid cols={3}>
          <TextField
            label="Financial year (start)"
            inputMode="numeric"
            required
            value={v.year}
            onChange={(e) => set('year', e.target.value)}
            error={errs.year}
          />
          <TextField
            label="CSR individual (%)"
            inputMode="decimal"
            value={v.csrIndividual}
            onChange={(e) => set('csrIndividual', e.target.value)}
            error={errs.csrIndividual}
          />
          <TextField
            label="CSR group (%)"
            inputMode="decimal"
            value={v.csrGroup}
            onChange={(e) => set('csrGroup', e.target.value)}
            error={errs.csrGroup}
          />
          <TextField
            label="Incurred claim ratio (%)"
            inputMode="decimal"
            value={v.icr}
            onChange={(e) => set('icr', e.target.value)}
            error={errs.icr}
          />
          <TextField
            label="Solvency ratio (%)"
            inputMode="decimal"
            value={v.solvency}
            onChange={(e) => set('solvency', e.target.value)}
            error={errs.solvency}
          />
          <TextField
            label="Verified on"
            type="date"
            value={v.verifiedAt}
            onChange={(e) => set('verifiedAt', e.target.value)}
          />
          <TextField
            label="Source"
            required
            wrapperClassName="sm:col-span-2"
            value={v.source}
            onChange={(e) => set('source', e.target.value)}
            error={errs.source}
            hint="e.g. IRDAI Annual Report 2023-24"
          />
          <TextField
            label="Source URL"
            type="url"
            value={v.sourceUrl}
            onChange={(e) => set('sourceUrl', e.target.value)}
            error={errs.sourceUrl}
          />
        </FormGrid>
        <Note>Enter only figures you can source.</Note>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}
