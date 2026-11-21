import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import { listCategories } from './api';
import { downloadTemplate, importWorkbook, type ImportReport } from './product-data-api';

export default function Workbook() {
  const cats = useQuery({ queryKey: ['catalog', 'categories'], queryFn: listCategories });
  const [category, setCategory] = useState('');
  const [withData, setWithData] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [cleanFor, setCleanFor] = useState<File | null>(null); // the file whose dry run came back clean
  const input = useRef<HTMLInputElement>(null);

  const dl = useMutation({
    mutationFn: () => downloadTemplate(category, withData),
    onError: () => toast.error('Could not download the template'),
  });
  const run = useMutation({
    mutationFn: (dryRun: boolean) => importWorkbook(file!, dryRun),
    onSuccess: (r, dryRun) => {
      setReport(r);
      setCleanFor(dryRun && r.errors.length === 0 && r.changes > 0 ? file : null);
      if (!dryRun && r.applied)
        toast.success(`Applied ${r.changes} changes to ${r.products} products`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Upload failed'),
  });

  return (
    <div>
      <PageHeader
        title="Workbook"
        description="Download a template (or an export of today's values), fill it in, and upload it. A dry run checks every cell and writes nothing."
        breadcrumbs={[{ label: 'Product data' }, { label: 'Workbook' }]}
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold text-ink">
            <FileSpreadsheet className="size-5 text-brand" aria-hidden /> 1. Download
          </h2>
          <label className="mb-3 grid gap-1 text-sm font-medium text-ink">
            Category
            <select
              className="h-11 rounded-xl border border-line bg-surface px-3 text-sm"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">Choose a category</option>
              {cats.data?.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-4 flex min-h-9 items-center gap-2 text-sm font-medium text-ink">
            <input
              type="checkbox"
              className="size-4"
              checked={withData}
              onChange={(e) => setWithData(e.target.checked)}
            />
            Include today&apos;s values (an export that re-imports cleanly)
          </label>
          <Button disabled={!category} loading={dl.isPending} onClick={() => dl.mutate()}>
            <Download className="size-4" aria-hidden /> Download .xlsx
          </Button>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Money is whole paise, percentages whole basis points, lists one item per line. An empty
            cell leaves the field alone; type [clear] to record &ldquo;not published&rdquo;. Never
            type 0 to mean unknown. Figures need a source on the Sources sheet.
          </p>
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold text-ink">
            <Upload className="size-5 text-brand" aria-hidden /> 2. Check, then apply
          </h2>
          <input
            ref={input}
            type="file"
            accept=".xlsx"
            aria-label="Workbook file"
            className="mb-4 block w-full text-sm"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setReport(null);
              setCleanFor(null);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!file}
              loading={run.isPending && run.variables === true}
              onClick={() => run.mutate(true)}
            >
              Dry run (writes nothing)
            </Button>
            <Button
              disabled={!file || cleanFor !== file}
              loading={run.isPending && run.variables === false}
              onClick={() => run.mutate(false)}
            >
              Apply {report && cleanFor === file ? `${report.changes} changes` : ''}
            </Button>
          </div>
          <p className="mt-3 text-xs text-muted">
            Apply unlocks only after a dry run of this same file comes back with no errors. An
            upload with any error is refused whole, so the catalogue is never half changed. Changed
            products go back to draft for review.
          </p>
        </Card>
      </div>

      {report && (
        <Card className="mt-5 p-5" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-bold text-ink">
              {report.dryRun ? 'Dry run result' : report.applied ? 'Applied' : 'Not applied'}
            </h2>
            <Badge tone={report.errors.length ? 'danger' : 'success'}>
              {report.errors.length} errors
            </Badge>
            <span className="text-sm text-muted">
              {report.rowsRead} rows read · {report.products} products · {report.changes} changes
            </span>
          </div>
          {report.errors.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Rejected cells</caption>
                <thead className="bg-surface-alt text-xs uppercase tracking-wider text-muted">
                  <tr>
                    {['Sheet', 'Row', 'Column', 'Product', 'Problem'].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.errors.map((e, i) => (
                    <tr key={i} className="border-t border-line">
                      <td className="px-3 py-2">{e.sheet}</td>
                      <td className="px-3 py-2">{e.row}</td>
                      <td className="px-3 py-2">{e.column}</td>
                      <td className="px-3 py-2 font-medium text-ink">{e.slug}</td>
                      <td className="px-3 py-2 text-danger">{e.problem}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {report.preview.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Changes</caption>
                <thead className="bg-surface-alt text-xs uppercase tracking-wider text-muted">
                  <tr>
                    {['Product', 'Field', 'Before', 'After'].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.preview.map((c, i) => (
                    <tr key={i} className="border-t border-line align-top">
                      <td className="px-3 py-2 font-medium text-ink">{c.slug}</td>
                      <td className="px-3 py-2">{c.label}</td>
                      <td className="whitespace-pre-wrap px-3 py-2 text-muted">
                        {c.before || 'not published'}
                      </td>
                      <td className="whitespace-pre-wrap px-3 py-2 font-medium text-ink">
                        {c.after || 'not published'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
