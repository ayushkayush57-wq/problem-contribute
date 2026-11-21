import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, FileSearch, FileText, Lock, Trash2, Upload } from 'lucide-react';
import { ConfirmDialog } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Card, EmptyState, SelectField, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { Page, ListSkeleton } from '@/features/account/pages/common';
import { validateUpload } from '@/features/account/logic';
import { formatDate } from '@/lib/formatting';
import * as api from './api';
import type { VaultDoc } from './api';
import { ExtractionDialog } from './ExtractionDialog';
import { DocStatusBadge, ExpiryNote, fmtSize } from './parts';

const KIND_OPTIONS = api.VAULT_KINDS.map((k) => ({ value: k.value, label: k.label }));

function UploadForm() {
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState('SALARY_SLIP');
  const [label, setLabel] = useState('');
  const [expires, setExpires] = useState('');
  const [attest, setAttest] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const [warn, setWarn] = useState<string[]>([]);
  const masked = kind === 'AADHAAR_MASKED';
  const up = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      api.uploadDoc(file!, {
        kind,
        label: label.trim() || undefined,
        expiresAt: expires || undefined,
        attestMasked: masked ? attest : undefined,
      }),
    onSuccess: (r) => {
      toast.success(
        r.duplicate ? 'You already have this file in your vault' : 'Saved to your vault',
      );
      setWarn(r.warnings);
      setFile(null);
      setLabel('');
      setExpires('');
      setAttest(false);
      setErr('');
      if (ref.current) ref.current.value = '';
      void qc.invalidateQueries({ queryKey: api.vq.docs });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Upload failed'),
  });
  const ready = !!file && (!masked || attest);
  return (
    <Card
      className="rounded-3xl p-5 shadow-card sm:p-7"
      role="region"
      aria-labelledby="vault-upload"
    >
      <h2
        id="vault-upload"
        className="flex items-center gap-2 text-xl font-bold text-navy dark:text-white"
      >
        <span
          className="grid size-9 place-items-center rounded-xl bg-grad-brand text-white"
          aria-hidden="true"
        >
          <Upload className="size-4" />
        </span>
        Add a document
      </h2>
      <form
        className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) up.mutate();
        }}
      >
        <SelectField
          label="Document type"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setAttest(false);
            setWarn([]);
          }}
          options={KIND_OPTIONS}
        />
        <TextField
          label="Label (optional)"
          maxLength={80}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          hint="For example: September salary slip"
        />
        <TextField
          label="Expiry date (optional)"
          type="date"
          value={expires}
          onChange={(e) => setExpires(e.target.value)}
          hint="We remind you before it expires"
        />
        <div className="space-y-1.5 sm:col-span-2">
          <label htmlFor="vault-file" className="text-sm font-medium text-navy">
            File
          </label>
          <input
            id="vault-file"
            ref={ref}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="block min-h-28 w-full cursor-pointer rounded-2xl border-2 border-dashed border-line bg-surface-alt p-5 text-sm text-muted transition-colors hover:border-brand hover:bg-surface-blue file:mr-4 file:min-h-11 file:cursor-pointer file:rounded-full file:border-0 file:bg-grad-brand file:px-5 file:py-2 file:text-sm file:font-semibold file:text-white"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              const bad = f ? validateUpload(f) : null;
              setErr(bad ?? '');
              setFile(bad ? null : f);
            }}
            aria-describedby="vault-file-hint"
          />
          <p id="vault-file-hint" className="text-xs text-muted">
            PDF, JPEG or PNG, up to 5 MB.
          </p>
        </div>
        {masked && (
          <div
            className="rounded-2xl border border-gold/40 bg-surface-gold p-4 text-sm sm:col-span-2"
            role="note"
          >
            <p className="font-semibold text-warning dark:text-amber-300">Masked Aadhaar only</p>
            <p className="mt-1">
              We never store a full Aadhaar number. Hide the first 8 digits before you upload; only
              the last 4 may be visible.
            </p>
            <label className="mt-2 flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={attest}
                onChange={(e) => setAttest(e.target.checked)}
              />
              The first 8 digits of the Aadhaar number are hidden in this file.
            </label>
          </div>
        )}
        {kind === 'ADDRESS_PROOF' && (
          <p className="text-sm text-muted sm:col-span-2" role="note">
            If your address proof is an Aadhaar card, hide the first 8 digits of the number before
            uploading.
          </p>
        )}
        {err && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {err}
          </p>
        )}
        <div className="sm:col-span-2">
          <Button
            type="submit"
            className="glow-btn rounded-full"
            loading={up.isPending}
            disabled={!ready}
          >
            <Upload className="size-4" aria-hidden />
            Upload to vault
          </Button>
        </div>
      </form>
      {warn.length > 0 && (
        <ul className="mt-3 list-inside list-disc text-sm text-warning" role="status">
          {warn.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function EditDialog({ doc, onClose }: { doc: VaultDoc | null; onClose: () => void }) {
  const qc = useQueryClient();
  return (
    <Modal open={!!doc} onOpenChange={(o) => !o && onClose()} title="Edit details">
      {doc && <EditBody key={doc.id} doc={doc} onClose={onClose} qc={qc} />}
    </Modal>
  );
}
function EditBody({
  doc,
  onClose,
  qc,
}: {
  doc: VaultDoc;
  onClose: () => void;
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [label, setLabel] = useState(doc.label ?? '');
  const [exp, setExp] = useState(doc.expiresAt ? doc.expiresAt.slice(0, 10) : '');
  const save = useMutation({
    mutationFn: () =>
      api.updateDoc(doc.id, {
        label: label.trim() || null,
        expiresAt: exp ? new Date(`${exp}T00:00:00Z`).toISOString() : null,
      }),
    onSuccess: () => {
      toast.success('Saved');
      void qc.invalidateQueries({ queryKey: api.vq.docs });
      onClose();
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <TextField
        label="Label"
        maxLength={80}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <TextField
        label="Expiry date"
        type="date"
        value={exp}
        onChange={(e) => setExp(e.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

function DocCard({
  doc,
  onRead,
  onEdit,
  onDelete,
}: {
  doc: VaultDoc;
  onRead: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const dl = useMutation({
    mutationFn: () => api.docDownloadUrl(doc.id),
    onSuccess: (r) => {
      window.location.assign(r.url);
    },
  });
  const usable = doc.status === 'ACTIVE' || doc.status === 'EXPIRED';
  return (
    <li className="min-w-0">
      <Card className="card-premium flex h-full flex-col space-y-3 p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="flex items-center gap-3 font-bold text-navy dark:text-white">
              <span
                className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-blue text-brand"
                aria-hidden="true"
              >
                <FileText className="size-5" />
              </span>
              <span className="break-words">{api.kindLabel(doc.kind)}</span>
            </h3>
            {doc.label && <p className="text-sm">{doc.label}</p>}
            <p className="break-all text-xs text-muted">
              {doc.filename ?? 'Document'} · {fmtSize(doc.sizeBytes)} · Added{' '}
              {formatDate(doc.createdAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DocStatusBadge status={doc.status} />
            <ExpiryNote expiry={doc.expiry} expiresAt={doc.expiresAt} />
          </div>
        </div>
        {doc.shares.length > 0 && (
          <p className="text-xs text-muted">
            Shared with:{' '}
            {doc.shares.map((s) => (
              <Link
                key={s.id}
                className="mr-2 font-semibold text-brand hover:underline"
                to={`/account/applications/${s.applicationId}`}
              >
                {s.applicationReference}
              </Link>
            ))}
          </p>
        )}
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            loading={dl.isPending}
            disabled={!usable}
            onClick={() => dl.mutate()}
            aria-label={`Download ${api.kindLabel(doc.kind)}`}
          >
            <Download className="size-4" aria-hidden />
            Download
          </Button>
          {doc.extractable && (
            <Button
              size="sm"
              variant="outline"
              disabled={doc.status !== 'ACTIVE'}
              onClick={onRead}
              aria-label={`Read values from ${api.kindLabel(doc.kind)}`}
            >
              <FileSearch className="size-4" aria-hidden />
              Read values
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={onEdit}
            aria-label={`Edit details of ${api.kindLabel(doc.kind)}`}
          >
            Edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={onDelete}
            aria-label={`Delete ${api.kindLabel(doc.kind)}`}
          >
            <Trash2 className="size-4" aria-hidden />
            Delete
          </Button>
        </div>
      </Card>
    </li>
  );
}

export default function VaultPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: api.vq.docs, queryFn: api.listDocs });
  const [reading, setReading] = useState<VaultDoc | null>(null);
  const [editing, setEditing] = useState<VaultDoc | null>(null);
  const [deleting, setDeleting] = useState<VaultDoc | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => api.deleteDoc(id),
    onSuccess: () => {
      toast.success('Document deleted');
      setDeleting(null);
      void qc.invalidateQueries({ queryKey: api.vq.docs });
    },
  });
  // the dialog keeps showing fresh data: derive from the list
  const current = (d: VaultDoc | null) => (d ? (q.data?.find((x) => x.id === d.id) ?? d) : null);

  return (
    <Page
      title="Document vault"
      description="Upload a document once and reuse it. A document only reaches an application when you share it there, with your consent each time."
    >
      <div className="space-y-5">
        <p
          className="flex items-start gap-3 rounded-2xl border border-line bg-surface-blue p-4 text-sm"
          role="note"
        >
          <Lock className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
          <span>
            Files are scanned and kept private to you. Staff can see that a document exists, never
            its contents, unless you share it with an application. We never store a full Aadhaar
            number.
          </span>
        </p>
        <UploadForm />
        <section aria-labelledby="vault-list" className="space-y-3">
          <h2 id="vault-list" className="text-xl font-bold text-navy dark:text-white">
            Your documents
          </h2>
          {q.isLoading ? (
            <ListSkeleton rows={3} />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : !q.data?.length ? (
            <EmptyState
              title="Your vault is empty"
              body="Add a document above. You can then attach it to any application without uploading it again."
            />
          ) : (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {q.data.map((d) => (
                <DocCard
                  key={d.id}
                  doc={d}
                  onRead={() => setReading(d)}
                  onEdit={() => setEditing(d)}
                  onDelete={() => setDeleting(d)}
                />
              ))}
            </ul>
          )}
        </section>
        <p className="text-xs text-muted">
          Deleting a document also withdraws it from any application it was shared with. Retention
          and erasure are described in{' '}
          <Link className="font-semibold text-brand hover:underline" to="/account/privacy">
            Consents & privacy
          </Link>
          .
        </p>
      </div>
      <ExtractionDialog
        doc={current(reading)}
        open={!!reading}
        onOpenChange={(o) => !o && setReading(null)}
      />
      <EditDialog doc={current(editing)} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this document?"
        danger
        confirmLabel="Delete document"
        loading={del.isPending}
        onConfirm={() => deleting && del.mutate(deleting.id)}
        body={
          deleting && deleting.shares.length > 0
            ? `It is shared with ${deleting.shares.length} application${deleting.shares.length > 1 ? 's' : ''}. Deleting it removes it from them too.`
            : 'You will not be able to use it again.'
        }
      />
    </Page>
  );
}
