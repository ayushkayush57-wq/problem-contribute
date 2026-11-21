import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, RotateCcw, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import {
  ConfirmDialog,
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { ApiError } from '@/lib/api/client';
import { formatDate } from '@/lib/formatting';
import {
  commitImport,
  downloadBlob,
  getImport,
  getImportHistory,
  qk,
  retryImport,
  rollbackImport,
  uploadImport,
} from './api';
import { scanFile, type CsvCheck } from './csv-preview';
import {
  expectedColumns,
  IMPORT_SCHEMAS,
  UNSUPPORTED_IMPORT_KINDS,
  type ImportKind,
} from './import-schemas';
import { messagesOf } from './server-errors';
import { ErrorList, Note, Section, shortId, useAction } from './ui';
import { usePagedQuery } from '@/lib/api/hooks';
import type { ImportHistoryEntry, ImportJob, ImportRow } from './types';

const ACTIVE = new Set(['UPLOADED', 'VALIDATING', 'COMMITTING']);

export default function Imports() {
  const [kind, setKind] = useState<ImportKind>('PARTNERS');
  const [jobId, setJobId] = useState<string | null>(null);
  const [histPage, setHistPage] = useState(1);
  const history = usePagedQuery<ImportJob>(qk.imports, '/admin/imports', {
    page: histPage,
    pageSize: 20,
  });
  return (
    <>
      <PageHeader
        title="Imports"
        description="Bulk-create partners, products or insurance products, or load rate cards, from a CSV file. Uploads are always validated first; nothing is created until someone else commits."
      />
      <div className="space-y-5">
        <UploadStep kind={kind} setKind={setKind} onUploaded={setJobId} />
        {jobId && <JobPanel id={jobId} />}
        <Section
          title="Import history"
          hint="Newest first, with who uploaded and committed each file."
        >
          <DataTable<ImportJob>
            caption="Import history"
            rows={history.data?.items}
            loading={history.isPending}
            error={history.error}
            onRetry={() => void history.refetch()}
            rowKey={(r) => r.id}
            onRowClick={(r) => setJobId(r.id)}
            columns={[
              {
                key: 'f',
                header: 'File',
                cell: (r) => (
                  <button
                    className="font-semibold text-ink hover:underline"
                    onClick={() => setJobId(r.id)}
                  >
                    {r.filename}
                  </button>
                ),
              },
              { key: 'k', header: 'Kind', cell: (r) => r.kind },
              { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
              { key: 'r', header: 'Rows', cell: (r) => `${r.validRows}/${r.totalRows} valid` },
              {
                key: 'u',
                header: 'Uploaded by',
                cell: (r) => r.createdByEmail ?? r.createdByName ?? shortId(r.createdBy),
              },
              { key: 'c', header: 'When', cell: (r) => formatDate(r.createdAt, true) },
            ]}
          />
          {history.data && (
            <Pagination
              page={history.data.page}
              pageSize={history.data.pageSize}
              total={history.data.total}
              onPage={setHistPage}
            />
          )}
        </Section>
      </div>
    </>
  );
}

function UploadStep({
  kind,
  setKind,
  onUploaded,
}: {
  kind: ImportKind;
  setKind: (k: ImportKind) => void;
  onUploaded: (id: string) => void;
}) {
  const schema = IMPORT_SCHEMAS[kind];
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [check, setCheck] = useState<CsvCheck | null>(null);
  const [scanning, setScanning] = useState(false);
  const [dlErr, setDlErr] = useState<string | null>(null);
  const up = useAction((v: { f: File; k: ImportKind }) => uploadImport(v.f, v.k), {
    silent: true,
    invalidate: [qk.imports],
    success: 'Uploaded. Validating…',
    onSuccess: (r) => {
      onUploaded(r.id);
      setFile(null);
      setCheck(null);
      if (input.current) input.current.value = '';
    },
  });
  const scan = async (f: File | null, k: ImportKind) => {
    setFile(f);
    setCheck(null);
    if (!f) return;
    setScanning(true);
    try {
      setCheck(await scanFile(f, expectedColumns(k)));
    } finally {
      setScanning(false);
    }
  };
  return (
    <Section title="1. Choose a kind and upload a CSV">
      <fieldset className="mb-4">
        <legend className="mb-2 text-sm font-medium text-ink">What are you importing?</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(IMPORT_SCHEMAS) as ImportKind[]).map((k) => (
            <label
              key={k}
              className={`cursor-pointer rounded-xl border px-4 py-2 text-sm ${kind === k ? 'border-brand bg-surface-blue font-semibold' : 'border-line'}`}
            >
              <input
                type="radio"
                name="kind"
                className="sr-only"
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  void scan(file, k);
                }}
              />
              {IMPORT_SCHEMAS[k].label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">
          The backend supports Partners, Products, Insurance products and Rate slabs imports.{' '}
          {UNSUPPORTED_IMPORT_KINDS.join(', ')} are not supported.
        </p>
      </fieldset>
      <p className="mb-3 text-sm">{schema.summary}</p>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setDlErr(null);
            downloadBlob(`/admin/imports/templates/${kind}`, schema.templateFilename).catch((e) =>
              setDlErr(messagesOf(e).join(' ')),
            );
          }}
        >
          <Download className="size-4" />
          Download template
        </Button>
        {dlErr && (
          <span role="alert" className="text-xs text-danger">
            {dlErr}
          </span>
        )}
      </div>
      <ColumnGuide kind={kind} />
      <Note>
        Only CSV is accepted (UTF-8, header row, max 5 MB and 5,000 rows). In Excel or LibreOffice
        use File, Save As, CSV (UTF-8). Excel files (.xlsx) are not supported because no safe
        server-side parser is available.
      </Note>
      <div className="mt-4">
        <label className="block text-sm font-medium text-ink">
          CSV file
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="mt-1.5 block w-full text-sm"
            onChange={(e) => void scan(e.target.files?.[0] ?? null, kind)}
          />
        </label>
        {scanning && (
          <p role="status" className="mt-2 text-sm text-muted">
            Checking file…
          </p>
        )}
        {check && (
          <div className="mt-3 space-y-3">
            <ErrorList title="This file cannot be uploaded" items={check.errors} />
            {check.ok && (
              <p className="text-sm text-success">
                {check.dataRows.toLocaleString('en-IN')} data row(s) detected. Preview of the first{' '}
                {check.previewRows.length}:
              </p>
            )}
            {check.header.length > 0 && <PreviewTable check={check} />}
          </div>
        )}
        <div className="mt-4">
          <Can perm="imports:manage">
            <Button
              disabled={!file || !check?.ok}
              loading={up.isPending}
              onClick={() => file && up.mutate({ f: file, k: kind }, {})}
            >
              <FileUp className="size-4" />
              Upload and validate
            </Button>
          </Can>
        </div>
        {up.error ? (
          <div className="mt-3">
            <ErrorList items={messagesOf(up.error)} />
          </div>
        ) : null}
      </div>
    </Section>
  );
}

function PreviewTable({ check }: { check: CsvCheck }) {
  return (
    <div className="max-h-72 overflow-auto rounded-xl border border-line">
      <table className="w-full text-left text-xs">
        <caption className="sr-only">CSV preview</caption>
        <thead className="sticky top-0 bg-surface-blue">
          <tr>
            {check.header.map((h, i) => (
              <th key={i} scope="col" className="whitespace-nowrap px-2 py-1.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {check.previewRows.slice(0, 50).map((r, i) => (
            <tr key={i}>
              {check.header.map((_, c) => (
                <td key={c} className="max-w-48 truncate px-2 py-1" title={r[c]}>
                  {r[c]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ColumnGuide({ kind }: { kind: ImportKind }) {
  const s = IMPORT_SCHEMAS[kind];
  return (
    <details className="mb-4 rounded-xl border border-line p-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink">
        Column guide ({s.columns.length} columns)
      </summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <caption className="sr-only">Columns for {s.label}</caption>
          <thead>
            <tr className="text-muted">
              <th className="py-1 pr-3">Column</th>
              <th className="pr-3">Required</th>
              <th className="pr-3">Rule</th>
              <th>Example</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {s.columns.map((c) => (
              <tr key={c.name}>
                <td className="py-1 pr-3 font-mono">{c.name}</td>
                <td className="pr-3">
                  {c.required === true ? 'Yes' : c.required === false ? 'No' : `If ${c.required}`}
                </td>
                <td className="pr-3">{c.rule}</td>
                <td className="font-mono">{c.example}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted">
        {s.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
        {s.extraColumnsHint && <li>{s.extraColumnsHint}</li>}
        <li>
          List cells use ; as separator. Empty cell means absent. Other unknown columns are
          rejected.
        </li>
      </ul>
    </details>
  );
}

function JobPanel({ id }: { id: string }) {
  const job = useQuery({
    queryKey: qk.importJob(id),
    queryFn: () => getImport(id),
    refetchInterval: (q) => (q.state.data && !ACTIVE.has(q.state.data.status) ? false : 2000),
  });
  const qc = useQueryClient();
  const [skip, setSkip] = useState(false);
  const [confirm, setConfirm] = useState<'commit' | 'rollback' | null>(null);
  const [commitErr, setCommitErr] = useState<string[]>([]);
  const status = job.data?.status;
  const prev = useRef(status);
  useEffect(() => {
    if (prev.current !== status) {
      prev.current = status;
      void qc.invalidateQueries({ queryKey: qk.importRows(id) });
      void qc.invalidateQueries({ queryKey: qk.imports });
    }
  }, [status, id, qc]);
  const inv = [qk.importJob(id), qk.imports, qk.importRows(id)];
  const commit = useAction(() => commitImport(id, skip), {
    silent: true,
    invalidate: inv,
    success: 'Commit requested. Waiting for the server to finish; results appear below.',
    onSuccess: () => {
      setConfirm(null);
      setCommitErr([]);
    },
  });
  const retry = useAction(() => retryImport(id), {
    invalidate: inv,
    success: 'Retrying failed rows',
  });
  const rollback = useAction(() => rollbackImport(id), {
    invalidate: inv,
    success: (r) =>
      r.reopened !== undefined
        ? `Rolled back: ${r.archived} rate slab(s) removed, ${r.reopened} previous slab(s) re-opened`
        : `Rolled back: ${r.archived} archived, ${r.keptBecauseProgressed} kept (already progressed)`,
    onSuccess: () => setConfirm(null),
  });
  const [dlErr, setDlErr] = useState<string | null>(null);
  if (job.isPending)
    return (
      <Card className="p-5 text-sm text-muted" role="status">
        Loading import…
      </Card>
    );
  if (job.error) return <ErrorList items={messagesOf(job.error)} />;
  const j = job.data;
  const busy = ACTIVE.has(j.status);
  const forbidden =
    commit.error instanceof ApiError && commit.error.status === 403 && !commit.error.stepUpRequired;
  return (
    <Section
      title={`2. Import ${j.filename}`}
      hint={`${j.kind} · ${shortId(j.id)} · uploaded ${formatDate(j.createdAt, true)}`}
    >
      <div className="flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
        <StatusBadge status={j.status} />
        {busy && <span className="text-muted">Working… checking every 2 seconds</span>}
      </div>
      {j.error && (
        <div className="mt-3">
          <ErrorList title="Import failed" items={[j.error]} />
          <p className="mt-2 text-xs text-muted">
            Fix the file and upload it again; failed imports cannot be resumed.
          </p>
        </div>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
        {(
          [
            ['Total', j.totalRows],
            ['Valid', j.validRows],
            ['Invalid or duplicate', j.invalidRows],
            ['Applied', j.appliedRows],
            ['Failed', j.failedRows],
          ] as const
        ).map(([l, v]) => (
          <div key={l} className="rounded-xl bg-surface-blue/60 p-3">
            <dt className="text-xs text-muted">{l}</dt>
            <dd className="text-xl font-bold">{v}</dd>
          </div>
        ))}
      </dl>
      {j.status === 'COMPLETED' && (
        <p role="status" className="mt-3 text-sm font-medium text-success">
          Server confirmed: import completed. {j.appliedRows} record(s){' '}
          {j.kind === 'RATE_SLABS'
            ? 'applied and live from their effective dates'
            : 'created as drafts'}
          {j.failedRows > 0
            ? `, ${j.failedRows} row(s) failed (see errors below; you can retry them)`
            : ''}
          .
        </p>
      )}
      {j.status === 'ROLLED_BACK' && (
        <p role="status" className="mt-3 text-sm text-muted">
          This import was rolled back.
        </p>
      )}
      {j.status === 'PREVIEW_READY' && (
        <Can perm="imports:commit">
          <div className="mt-4 space-y-3 rounded-xl border border-line p-4">
            <Note>
              Four-eyes rule: the person who uploaded an import cannot commit it. Ask a colleague
              with commit permission to open this import and commit it. Committing needs step-up
              (TOTP).
            </Note>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
              Skip invalid rows and import only the {j.validRows} valid row(s)
              {j.invalidRows > 0 && !skip && (
                <span className="text-warning">
                  {' '}
                  (required while {j.invalidRows} row(s) are invalid)
                </span>
              )}
            </label>
            <Button
              onClick={() => {
                setCommitErr([]);
                setConfirm('commit');
              }}
              disabled={j.validRows === 0 || (j.invalidRows > 0 && !skip)}
            >
              Commit import…
            </Button>
            {forbidden && (
              <ErrorList
                title="You cannot commit this import"
                items={[commit.error instanceof Error ? commit.error.message : 'Forbidden']}
              />
            )}
          </div>
        </Can>
      )}
      {j.status === 'COMPLETED' && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Can perm="imports:commit">
            {j.failedRows > 0 && (
              <Button
                variant="outline"
                size="sm"
                loading={retry.isPending}
                onClick={() => retry.mutate(undefined)}
              >
                <RotateCcw className="size-4" />
                Retry failed rows
              </Button>
            )}
            <Button variant="danger" size="sm" onClick={() => setConfirm('rollback')}>
              <Undo2 className="size-4" />
              Roll back…
            </Button>
          </Can>
        </div>
      )}
      {(j.invalidRows > 0 || j.failedRows > 0) && (
        <div className="mt-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDlErr(null);
              downloadBlob(
                `/admin/imports/${id}/errors.csv`,
                `import-${id.slice(0, 8)}-errors.csv`,
              ).catch((e) => setDlErr(messagesOf(e).join(' ')));
            }}
          >
            <Download className="size-4" />
            Download errors.csv
          </Button>
          <p className="mt-1 text-xs text-muted">
            Columns row, status and errors come first, followed by your original cells. Fix the
            rows, delete the first three columns and upload the file again.
          </p>
          {dlErr && (
            <p role="alert" className="text-xs text-danger">
              {dlErr}
            </p>
          )}
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        Uploaded by {j.createdByEmail ?? shortId(j.createdBy)}
        {j.committedBy ? `, committed by ${j.committedByEmail ?? shortId(j.committedBy)}` : ''}.
      </p>
      <HistoryList id={id} status={j.status} />
      <RowsTable id={id} />
      <ConfirmDialog
        open={confirm === 'commit'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Commit this import?"
        confirmLabel="Commit"
        loading={commit.isPending}
        body={
          <div className="space-y-2">
            <p>
              {j.kind === 'RATE_SLABS'
                ? `This makes ${skip ? j.validRows : j.totalRows} rate slab(s) live from their effective dates and ends the previous version of each product.`
                : `This creates ${skip ? j.validRows : j.totalRows} record(s) as drafts.`}{' '}
              Each row is applied independently.
            </p>
            <ErrorList items={commitErr} />
          </div>
        }
        onConfirm={() => commit.mutate(undefined, { onError: (e) => setCommitErr(messagesOf(e)) })}
      />
      <ConfirmDialog
        open={confirm === 'rollback'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Roll back this import?"
        danger
        confirmLabel="Roll back"
        loading={rollback.isPending}
        body={
          j.kind === 'RATE_SLABS'
            ? 'The slabs created by this import are removed and the previous rate card version is re-opened. Rate snapshots already recorded stay as history. This cannot be undone.'
            : 'Records created by this import are archived only if they are still drafts; anything already progressed is kept. This cannot be undone.'
        }
        onConfirm={() => rollback.mutate(undefined)}
      />
    </Section>
  );
}

function RowsTable({ id }: { id: string }) {
  const [status, setStatus] = useState('');
  const [pg, setPg] = useState(1);
  const q = usePagedQuery<ImportRow>(qk.importRows(id), `/admin/imports/${id}/rows`, {
    status,
    page: pg,
    pageSize: 50,
  });
  return (
    <div className="mt-6">
      <div className="mb-2 flex items-end justify-between gap-3">
        <h3 className="text-sm font-bold text-ink">Rows</h3>
        <FilterSelect
          label="Row status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPg(1);
          }}
          options={['VALID', 'INVALID', 'DUPLICATE', 'APPLIED', 'FAILED']}
        />
      </div>
      <DataTable<ImportRow>
        caption="Import rows"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        empty={
          <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">
            No rows to show yet.
          </p>
        }
        columns={[
          { key: 'n', header: 'Row', cell: (r) => r.rowNumber },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'e',
            header: 'Errors',
            cell: (r) =>
              r.errors.length ? (
                <ul className="list-disc pl-4 text-xs text-danger">
                  {r.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              ) : (
                '—'
              ),
          },
          {
            key: 'd',
            header: 'Data',
            cell: (r) => (
              <code className="block max-w-xs truncate text-xs" title={JSON.stringify(r.data)}>
                {JSON.stringify(r.data)}
              </code>
            ),
          },
          { key: 'i', header: 'Created', cell: (r) => (r.entityId ? shortId(r.entityId) : '—') },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={setPg}
        />
      )}
    </div>
  );
}

function HistoryList({ id, status }: { id: string; status: string }) {
  const q = useQuery({
    queryKey: [...qk.importHistory(id), status],
    queryFn: () => getImportHistory(id),
  });
  if (q.isPending || q.error || !q.data?.length) return null;
  return (
    <details className="mt-4 rounded-xl border border-line p-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink">
        Audit trail ({q.data.length})
      </summary>
      <ol className="mt-2 space-y-1 text-xs">
        {q.data.map((h: ImportHistoryEntry) => (
          <li key={h.id}>
            <span className="font-mono">{h.action}</span> ·{' '}
            {h.actorEmail ??
              (h.actorType === 'SYSTEM'
                ? 'system'
                : h.actorId
                  ? shortId(h.actorId)
                  : 'unknown')}{' '}
            · {formatDate(h.createdAt, true)}
          </li>
        ))}
      </ol>
    </details>
  );
}
