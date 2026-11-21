import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import {
  docsKey,
  deleteMyDocument,
  documentDownloadUrl,
  listMyDocuments,
  type MyDocument,
} from '../api-documents';

const kb = (n: number | null) =>
  n == null
    ? ''
    : n >= 1_048_576
      ? `${(n / 1_048_576).toFixed(1)} MB`
      : `${Math.max(1, Math.round(n / 1024))} KB`;

/**
 * Files the customer has uploaded for this application. Download uses a short-lived signed link; delete is offered
 * only while the application is still being assembled and never for documents the provider has verified.
 */
export function ApplicationDocuments({ applicationId }: { applicationId: string }) {
  const qc = useQueryClient();
  const key = docsKey(applicationId);
  const q = useQuery({ queryKey: key, queryFn: () => listMyDocuments(applicationId) });
  const [target, setTarget] = useState<MyDocument | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['account', 'apps', applicationId] });
    void qc.invalidateQueries({ queryKey: ['account', 'tasks'] });
  };
  const download = useMutation({
    mutationFn: (d: MyDocument) => documentDownloadUrl(applicationId, d.id),
    onSuccess: (r) => {
      window.open(r.url, '_blank', 'noopener');
      toast.success('Your download link works for a few minutes.');
    },
  });
  const del = useMutation({
    mutationFn: (d: MyDocument) => deleteMyDocument(applicationId, d.id),
    onSuccess: () => {
      toast.success('File deleted');
      setTarget(null);
      refresh();
    },
  });
  const files = (q.data ?? []).filter((d) => d.status !== 'REQUESTED');
  return (
    <Card className="p-5" aria-labelledby="my-files-h">
      <h2 id="my-files-h" className="font-bold text-ink">
        Your uploaded files
      </h2>
      {q.isLoading ? (
        <p className="mt-2 text-sm text-muted" role="status">
          Loading your files...
        </p>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
      ) : !files.length ? (
        <p className="mt-2 text-sm text-muted">
          You have not uploaded any files for this application yet.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {files.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium">{titleCase(d.docType)}</p>
                <p className="truncate text-xs text-muted">
                  {d.filename ?? 'File'}
                  {d.sizeBytes ? ` · ${kb(d.sizeBytes)}` : ''} · {formatDate(d.updatedAt)}
                </p>
                {d.deleteBlockedReason && (
                  <p className="mt-1 text-xs text-muted">{d.deleteBlockedReason}</p>
                )}
              </div>
              <div className="flex gap-2">
                {d.canDownload && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={download.isPending && download.variables?.id === d.id}
                    onClick={() => download.mutate(d)}
                  >
                    <Download className="size-4" aria-hidden />
                    Download<span className="sr-only"> {titleCase(d.docType)}</span>
                  </Button>
                )}
                {d.canDelete && (
                  <Button size="sm" variant="danger" onClick={() => setTarget(d)}>
                    <Trash2 className="size-4" aria-hidden />
                    Delete<span className="sr-only"> {titleCase(d.docType)}</span>
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted">
        Files you upload are kept private. You can delete a file until the provider starts reviewing
        your application; verified files cannot be deleted.
      </p>
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Delete this file?"
        danger
        confirmLabel="Delete file"
        loading={del.isPending}
        body={
          <>
            {target
              ? `${titleCase(target.docType)} (${target.filename ?? 'file'}) will be removed. You can upload it again later.`
              : ''}
          </>
        }
        onConfirm={() => target && del.mutate(target)}
      />
    </Card>
  );
}
