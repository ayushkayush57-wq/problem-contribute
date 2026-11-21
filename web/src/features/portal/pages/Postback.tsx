import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { DataTable, StatusBadge } from '@/components/admin/kit';
import { formatDate } from '@/lib/formatting';
import {
  fetchDeliveries,
  fetchPostback,
  qk,
  retryDelivery,
  savePostback,
  type PostbackConfig,
} from '../api';
import { CopyButton, PortalHeader, QueryView } from '../ui';

const URL_OK = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
};

function PostbackForm({
  config: c,
  macros,
  signing,
  onSecret,
}: {
  config: PostbackConfig | null;
  macros: string[];
  signing: string;
  onSecret: (s: string) => void;
}) {
  const qc = useQueryClient();
  const [url, setUrl] = useState(c?.url ?? '');
  const [method, setMethod] = useState<'GET' | 'POST'>(c?.method ?? 'GET');
  const [enabled, setEnabled] = useState(c?.enabled ?? true);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (rotate: boolean) =>
      savePostback({ url: url.trim(), method, enabled, ...(rotate ? { rotateSecret: true } : {}) }),
    onSuccess: (r) => {
      toast.success('Postback settings saved');
      if (r.secret) onSecret(r.secret);
      void qc.invalidateQueries({ queryKey: qk.postback });
    },
  });
  const valid = URL_OK(url.trim());
  return (
    <Card className="mb-6 p-5 sm:p-6">
      <form
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !save.isPending) save.mutate(false);
        }}
      >
        <TextField
          label="Postback URL"
          required
          className="sm:col-span-2"
          wrapperClassName="sm:col-span-2"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://tracker.example.com/postback"
          error={url && !valid ? 'Enter a valid https URL' : undefined}
          hint="Public https address. Parameters are appended as a query string (GET) or form body (POST)."
        />
        <SelectField
          label="Method"
          value={method}
          onChange={(e) => setMethod(e.target.value as 'GET' | 'POST')}
          options={[
            { value: 'GET', label: 'GET' },
            { value: 'POST', label: 'POST (form encoded)' },
          ]}
        />
        <label className="flex items-center gap-2 pt-7 text-sm">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Enabled
        </label>
        {save.isError && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {save.error.message}
          </p>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" loading={save.isPending} disabled={!valid}>
            Save
          </Button>
          {c && (
            <Button
              type="button"
              variant="outline"
              disabled={!valid || save.isPending}
              onClick={() => save.mutate(true)}
            >
              Rotate signing secret
            </Button>
          )}
        </div>
      </form>
      <div className="mt-5 text-sm text-muted">
        <p>
          <strong className="text-navy">Parameters:</strong> {macros.join(', ')}
        </p>
        <p className="mt-1">
          <strong className="text-navy">Signature:</strong> {signing}. Retries: up to 6 attempts
          with exponential back-off; your endpoint should answer 2xx.
        </p>
      </div>
    </Card>
  );
}

export default function Postback() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: qk.postback, queryFn: fetchPostback });
  const log = useQuery({ queryKey: qk.postbackLog, queryFn: fetchDeliveries });
  const [secret, setSecret] = useState<string | null>(null);
  const retry = useMutation({
    mutationFn: (id: string) => retryDelivery(id),
    onSuccess: () => {
      toast.success('Retry queued');
      void qc.invalidateQueries({ queryKey: qk.postbackLog });
    },
  });
  return (
    <>
      <PortalHeader
        title="Postback"
        description="We call your URL (server to server) each time one of your conversions is validated. Use it to credit your own tracker."
      />
      <QueryView q={cfg} rows={2}>
        {cfg.data && (
          <PostbackForm
            config={cfg.data.config}
            macros={cfg.data.macros}
            signing={cfg.data.signing}
            onSecret={setSecret}
          />
        )}
      </QueryView>
      <h2 className="mb-3 font-display text-lg font-bold text-navy">Delivery log</h2>
      <DataTable
        caption="Postback deliveries"
        rows={log.data?.items}
        loading={log.isPending}
        error={log.error}
        onRetry={() => void log.refetch()}
        rowKey={(r) => r.id}
        empty={<Card className="p-5 text-sm text-muted">No postbacks have been sent yet.</Card>}
        columns={[
          { key: 'at', header: 'When', cell: (r) => formatDate(r.at, true) },
          {
            key: 'ty',
            header: 'Conversion',
            cell: (r) => (
              <span>
                {r.type}
                <span className="block font-mono text-xs text-muted">
                  {r.conversion.slice(0, 8)}
                </span>
              </span>
            ),
          },
          {
            key: 'res',
            header: 'Result',
            cell: (r) => (
              <StatusBadge
                status={
                  r.result === 'DELIVERED' ? 'OK' : r.result === 'RETRYING' ? 'PENDING' : 'FAILED'
                }
              />
            ),
          },
          {
            key: 'd',
            header: 'Detail',
            cell: (r) =>
              `${r.detail.attempts ?? 0} attempt(s)${r.detail.httpStatus ? ` · HTTP ${r.detail.httpStatus}` : ''}${r.detail.error ? ` · ${r.detail.error}` : ''}`,
          },
          {
            key: 'a',
            header: '',
            cell: (r) =>
              r.result === 'FAILED' ? (
                <Button size="sm" variant="outline" onClick={() => retry.mutate(r.id)}>
                  Retry
                </Button>
              ) : null,
          },
        ]}
      />
      <Modal
        open={!!secret}
        onOpenChange={(o) => !o && setSecret(null)}
        title="Your signing secret"
      >
        <p className="text-sm">
          Shown once. Use it to verify the <code>sig</code> parameter on every postback.
        </p>
        <code className="mt-3 block break-all rounded bg-surface-blue p-3 text-xs select-all">
          {secret}
        </code>
        <div className="mt-4 flex justify-end gap-2">
          {secret && <CopyButton text={secret} label="Copy secret" />}
          <Button onClick={() => setSecret(null)}>Done</Button>
        </div>
      </Modal>
    </>
  );
}
