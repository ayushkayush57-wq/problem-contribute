import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, QrCode, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, FieldShell, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, StatusBadge } from '@/components/admin/kit';
import { formatDate } from '@/lib/formatting';
import {
  createLink,
  fetchCampaigns,
  fetchLinks,
  fetchMe,
  fetchQrSvg,
  qk,
  revokeLink,
} from '../api';
import { SUB_KEYS, UTM_KEYS, cleanUtm, linkState, validateExpiry, validateUtm } from '../logic';
import type { TrackingLink } from '../types';
import { CopyButton, PortalHeader, QueryView, shortId } from '../ui';

function Generator() {
  const qc = useQueryClient();
  const campaigns = useQuery({ queryKey: qk.campaigns, queryFn: fetchCampaigns });
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const approved = useMemo(
    () => (campaigns.data ?? []).filter((c) => c.myParticipation?.status === 'APPROVED'),
    [campaigns.data],
  );
  const [campaignId, setCampaignId] = useState('');
  const [landingPageId, setLanding] = useState('');
  const [productId, setProduct] = useState('');
  const [expires, setExpires] = useState('');
  const [utm, setUtm] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const campaign = approved.find((c) => c.id === campaignId);
  const utmErrs = validateUtm(utm);
  const expErr = validateExpiry(expires, campaign?.endsAt);
  const valid = !!campaign && !!landingPageId && Object.keys(utmErrs).length === 0 && !expErr;
  const m = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      createLink({
        campaignId,
        landingPageId,
        ...(productId ? { productId } : {}),
        ...(Object.keys(cleanUtm(utm)).length ? { utm: cleanUtm(utm) } : {}),
        ...(expires ? { expiresAt: new Date(expires).toISOString() } : {}),
      }),
    onSuccess: (l) => {
      toast.success('Link created');
      void navigator.clipboard?.writeText(l.url).catch(() => undefined);
      void qc.invalidateQueries({ queryKey: qk.links });
      setUtm({});
      setExpires('');
      setTouched(false);
    },
  });
  const canGen = me.data?.canGenerateLinks;
  return (
    <Card className="mb-6 p-5 sm:p-6">
      <h2 className="font-display text-lg font-bold text-navy">Generate a tracking link</h2>
      {me.data && !canGen && (
        <p
          role="status"
          className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-warning dark:bg-amber-950/30"
        >
          Link generation is off while your account is{' '}
          {me.data.status.toLowerCase().replace('_', ' ')}. It requires an Active account.
        </p>
      )}
      {campaigns.isSuccess && approved.length === 0 && (
        <p className="mt-2 text-sm text-muted">
          You can create links only for campaigns where your participation is approved. Apply on the
          Campaigns page first.
        </p>
      )}
      <form
        className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (valid && !m.isPending) m.mutate();
        }}
      >
        <FieldShell label="Campaign" required>
          {({ id, describedBy }) => (
            <select
              id={id}
              aria-describedby={describedBy}
              value={campaignId}
              onChange={(e) => {
                setCampaignId(e.target.value);
                setLanding('');
                setProduct('');
                setExpires('');
              }}
              className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm"
            >
              <option value="">Choose…</option>
              {approved.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </FieldShell>
        <FieldShell
          label="Landing page"
          required
          error={touched && campaign && !landingPageId ? 'Choose a landing page' : undefined}
        >
          {({ id, describedBy }) => (
            <select
              id={id}
              aria-describedby={describedBy}
              disabled={!campaign}
              value={landingPageId}
              onChange={(e) => setLanding(e.target.value)}
              className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm disabled:bg-surface-blue"
            >
              <option value="">Choose…</option>
              {campaign?.landingPages.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label} ({l.path})
                </option>
              ))}
            </select>
          )}
        </FieldShell>
        <FieldShell
          label="Product (optional)"
          hint="Product names are not provided by the portal API, so only IDs are shown."
        >
          {({ id, describedBy }) => (
            <select
              id={id}
              aria-describedby={describedBy}
              disabled={!campaign || campaign.productIds.length === 0}
              value={productId}
              onChange={(e) => setProduct(e.target.value)}
              className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm disabled:bg-surface-blue"
            >
              <option value="">No specific product</option>
              {campaign?.productIds.map((p, i) => (
                <option key={p} value={p}>
                  Product {i + 1} ({shortId(p)})
                </option>
              ))}
            </select>
          )}
        </FieldShell>
        <TextField
          label="Expires (optional)"
          type="datetime-local"
          disabled={!campaign}
          error={expErr ?? undefined}
          hint={
            campaign
              ? `Must be before the campaign ends (${formatDate(campaign.endsAt, true)}).`
              : undefined
          }
          value={expires}
          onChange={(e) => setExpires(e.target.value)}
        />
        <fieldset className="sm:col-span-2">
          <legend className="mb-2 text-sm font-medium text-navy">UTM parameters (optional)</legend>
          <p className="mb-2 text-xs text-muted">
            Letters, digits, dot, dash, underscore; up to 60 characters. Source and campaign default
            to your partner ID and the campaign code.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {UTM_KEYS.map((k) => (
              <TextField
                key={k}
                label={k}
                value={utm[k] ?? ''}
                maxLength={60}
                error={utmErrs[k]}
                onChange={(e) => setUtm((u) => ({ ...u, [k]: e.target.value }))}
              />
            ))}
          </div>
        </fieldset>
        <fieldset className="sm:col-span-2">
          <legend className="mb-2 text-sm font-medium text-navy">Sub-IDs (optional)</legend>
          <p className="mb-2 text-xs text-muted">
            Your own tags, for example the creative or placement. They are added to the landing URL
            and returned in postbacks so you can see what converted.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {SUB_KEYS.map((k) => (
              <TextField
                key={k}
                label={k}
                value={utm[k] ?? ''}
                maxLength={60}
                error={utmErrs[k]}
                onChange={(e) => setUtm((u) => ({ ...u, [k]: e.target.value }))}
              />
            ))}
          </div>
        </fieldset>
        {m.isError && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {m.error.message}
          </p>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" loading={m.isPending} disabled={!canGen || (touched && !valid)}>
            Create link
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** QR is fetched with auth and shown via a blob URL in an <img>; SVG is never injected as markup. */
function QrDialog({ link, onClose }: { link: TrackingLink | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['portal', 'qr', link?.id],
    queryFn: () => fetchQrSvg(link!.id),
    enabled: !!link,
    staleTime: 5 * 60_000,
  });
  // data: URL in an <img> never executes scripts and needs no revocation.
  const src = q.data ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(q.data)}` : null;
  const save = (href: string, name: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const downloadSvg = () => {
    if (src && link) save(src, `qr-${link.code}.svg`);
  };
  const downloadPng = () => {
    if (!src || !link) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = 1024;
      const ctx = c.getContext('2d');
      if (!ctx) return toast.error('Could not render PNG');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, 1024, 1024);
      c.toBlob((b) => {
        if (!b) return toast.error('Could not render PNG');
        const u = URL.createObjectURL(b);
        save(u, `qr-${link.code}.png`);
        setTimeout(() => URL.revokeObjectURL(u), 1000);
      }, 'image/png');
    };
    img.onerror = () => toast.error('Could not render PNG');
    img.src = src;
  };
  return (
    <Modal
      open={!!link}
      onOpenChange={(o) => !o && onClose()}
      title="QR code"
      description={link?.url}
    >
      <div className="flex flex-col items-center gap-4">
        {q.isPending ? (
          <div className="skeleton size-64" role="status" aria-label="Loading QR code" />
        ) : q.isError ? (
          <p role="alert" className="text-sm text-danger">
            {q.error.message || 'Could not load the QR code.'}
          </p>
        ) : (
          src && (
            <img
              src={src}
              alt={`QR code for ${link?.url}`}
              className="size-64 rounded-lg border border-line bg-white p-2"
            />
          )
        )}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={!src} onClick={downloadPng}>
            <Download className="size-4" />
            PNG
          </Button>
          <Button variant="outline" size="sm" disabled={!src} onClick={downloadSvg}>
            <Download className="size-4" />
            SVG
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default function Links() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.links, queryFn: fetchLinks });
  const campaigns = useQuery({ queryKey: qk.campaigns, queryFn: fetchCampaigns });
  const [qr, setQr] = useState<TrackingLink | null>(null);
  const [del, setDel] = useState<TrackingLink | null>(null);
  const [now] = useState(() => Date.now());
  const rev = useMutation({
    mutationFn: (id: string) => revokeLink(id),
    onSuccess: () => {
      toast.success('Link revoked');
      setDel(null);
      void qc.invalidateQueries({ queryKey: qk.links });
    },
  });
  const cname = (id: string) =>
    campaigns.data?.find((c) => c.id === id)?.name ?? `Campaign ${shortId(id)}`;
  return (
    <>
      <PortalHeader
        title="Tracking links"
        description="Share these links to earn attribution. Up to 50 active links per campaign."
      />
      <Generator />
      <h2 className="mb-3 font-display text-lg font-bold text-navy">Your links</h2>
      <QueryView q={q}>
        {q.data &&
          (q.data.length === 0 ? (
            <EmptyState title="No links yet" body="Create your first link above." />
          ) : (
            <ul className="space-y-3">
              {q.data.map((l) => {
                const st = linkState(l, now);
                return (
                  <Card key={l.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="break-all font-mono text-sm font-semibold text-navy">
                          {l.url}
                        </p>
                        <p className="mt-1 text-xs text-muted">
                          {cname(l.campaignId)} · created {formatDate(l.createdAt)}
                          {l.expiresAt
                            ? ` · expires ${formatDate(l.expiresAt, true)}`
                            : ' · no expiry'}
                        </p>
                        {Object.keys(l.utm).length > 0 && (
                          <p className="mt-1 break-all text-xs text-muted">
                            {Object.entries(l.utm)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                      <StatusBadge status={st} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <CopyButton text={l.url} label="Copy link" />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={st === 'REVOKED'}
                        onClick={() => setQr(l)}
                      >
                        <QrCode className="size-4" />
                        QR code
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={st === 'REVOKED'}
                        onClick={() => setDel(l)}
                      >
                        <Trash2 className="size-4" />
                        Revoke
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </ul>
          ))}
      </QueryView>
      <QrDialog link={qr} onClose={() => setQr(null)} />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title="Revoke this link?"
        danger
        confirmLabel="Revoke link"
        loading={rev.isPending}
        onConfirm={() => del && rev.mutate(del.id)}
        body={
          <>
            Visitors using <span className="break-all font-mono">{del?.url}</span> will be sent to
            the home page and no further clicks are attributed (it may take up to 15 seconds). This
            cannot be undone.
          </>
        }
      />
    </>
  );
}
