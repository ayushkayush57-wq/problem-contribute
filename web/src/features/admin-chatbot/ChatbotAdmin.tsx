import * as Tabs from '@radix-ui/react-tabs';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { Note, Section, useAction } from '@/features/admin-catalog/ui';
import { useUrlFilters } from '@/lib/api/hooks';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate } from '@/lib/formatting';
import {
  ck,
  deleteFaq,
  getOverview,
  getStats,
  getTranscript,
  listChunks,
  listSessions,
  reindex,
  runSandbox,
  saveFaq,
  setChunkActive,
  SOURCE_KINDS,
  type Chunk,
  type SessionRow,
} from './api';

const LANGS = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
];
const TAB =
  'rounded-t-lg px-4 py-2 text-sm font-semibold text-muted data-[state=active]:bg-surface data-[state=active]:text-ink data-[state=active]:shadow-card';

export default function ChatbotAdmin() {
  const { can } = useAuth();
  const manage = can('chatbot:manage');
  const view = can('chatbot:view_transcripts');
  return (
    <>
      <PageHeader
        title="Chatbot"
        description="Grounded assistant: it answers only from the knowledge chunks below (public data, never customer data) and cites them."
      />
      <Tabs.Root defaultValue={manage ? 'knowledge' : 'transcripts'}>
        <Tabs.List
          aria-label="Chatbot sections"
          className="mb-4 flex flex-wrap gap-1 border-b border-line"
        >
          {manage && (
            <Tabs.Trigger value="knowledge" className={TAB}>
              Knowledge
            </Tabs.Trigger>
          )}
          {manage && (
            <Tabs.Trigger value="faq" className={TAB}>
              FAQ editor
            </Tabs.Trigger>
          )}
          {manage && (
            <Tabs.Trigger value="sandbox" className={TAB}>
              Guardrail test console
            </Tabs.Trigger>
          )}
          {manage && (
            <Tabs.Trigger value="feedback" className={TAB}>
              Feedback
            </Tabs.Trigger>
          )}
          {view && (
            <Tabs.Trigger value="transcripts" className={TAB}>
              Transcripts
            </Tabs.Trigger>
          )}
        </Tabs.List>
        {manage && (
          <Tabs.Content value="knowledge">
            <Knowledge />
          </Tabs.Content>
        )}
        {manage && (
          <Tabs.Content value="faq">
            <Faq />
          </Tabs.Content>
        )}
        {manage && (
          <Tabs.Content value="sandbox">
            <SandboxTab />
          </Tabs.Content>
        )}
        {manage && (
          <Tabs.Content value="feedback">
            <Feedback />
          </Tabs.Content>
        )}
        {view && (
          <Tabs.Content value="transcripts">
            <Transcripts />
          </Tabs.Content>
        )}
      </Tabs.Root>
    </>
  );
}

function Knowledge() {
  const ov = useQuery({ queryKey: ck.overview, queryFn: getOverview });
  const { values, set, page } = useUrlFilters({ kind: '', q: '', active: '' });
  const params = {
    page,
    pageSize: 20,
    ...(values.kind ? { kind: values.kind } : {}),
    ...(values.q ? { q: values.q } : {}),
    ...(values.active ? { active: values.active } : {}),
  };
  const q = useQuery({
    queryKey: [...ck.chunks, params],
    queryFn: () => listChunks(params),
    placeholderData: (p) => p,
  });
  const re = useAction(() => reindex(), {
    invalidate: [ck.overview, ck.chunks],
    success: (r) => `Re-indexed: ${r.created} new, ${r.updated} changed, ${r.deleted} removed`,
  });
  const toggle = useAction((c: Chunk) => setChunkActive(c.id, !c.active), {
    invalidate: [ck.chunks, ck.overview],
    success: 'Saved',
  });
  const o = ov.data;
  return (
    <div className="space-y-4">
      <Section
        title="Status"
        actions={
          <Button variant="outline" loading={re.isPending} onClick={() => re.mutate(undefined)}>
            <RefreshCw className="size-4" />
            Re-index now
          </Button>
        }
      >
        {ov.error ? (
          <ErrorState error={ov.error} onRetry={() => void ov.refetch()} />
        ) : !o ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-muted">Model adapter</dt>
              <dd className="font-semibold">
                {o.adapter.provider}
                {o.adapter.simulated && (
                  <span className="ml-2 rounded bg-[color-mix(in_srgb,var(--brand-gold)_22%,var(--surface))] px-1.5 py-0.5 text-xs text-warning">
                    Simulated
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Assistant</dt>
              <dd className="font-semibold">{o.enabled ? 'On' : 'Off (kill switch)'}</dd>
            </div>
            <div>
              <dt className="text-muted">Chunks (active / disabled)</dt>
              <dd className="font-semibold">
                {o.knowledge.kinds.reduce((a, k) => a + k.active, 0)} /{' '}
                {o.knowledge.kinds.reduce((a, k) => a + k.disabled, 0)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Last indexed</dt>
              <dd className="font-semibold">
                {o.knowledge.lastIndexedAt ? formatDate(o.knowledge.lastIndexedAt) : 'never'}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Tokens today</dt>
              <dd className="font-semibold">
                {o.spend.tokens.toLocaleString()} / {o.spend.tokenLimit.toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Estimated cost today</dt>
              <dd className="font-semibold">${o.spend.estimatedUsd}</dd>
            </div>
            <div>
              <dt className="text-muted">Sessions / questions</dt>
              <dd className="font-semibold">
                {o.usage.sessions} / {o.usage.userMessages}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Vector search</dt>
              <dd className="font-semibold">
                {o.knowledge.vectorSearch ? 'On' : 'Off (lexical BM25)'}
              </dd>
            </div>
          </dl>
        )}
        <div className="mt-3">
          <Note>
            Sources: published products, lenders, glossary, CMS articles, FAQs and static policy
            pages. Re-indexing also runs after catalogue changes and every 6 hours. Disabled chunks
            stay disabled across re-indexes.
          </Note>
        </div>
      </Section>
      <div className="flex flex-wrap items-end gap-3">
        <SearchBox value={values.q} onChange={(v) => set({ q: v })} placeholder="Search chunks" />
        <FilterSelect
          label="Source"
          value={values.kind}
          onChange={(v) => set({ kind: v })}
          options={[...SOURCE_KINDS]}
        />
        <FilterSelect
          label="State"
          value={values.active}
          onChange={(v) => set({ active: v })}
          options={['true', 'false']}
        />
      </div>
      <DataTable<Chunk>
        caption="Knowledge chunks"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'k',
            header: 'Source',
            cell: (r) => (
              <>
                <span className="font-semibold">{r.sourceKind}</span>
                <br />
                <code className="text-xs">{r.sourceId}</code>
              </>
            ),
          },
          {
            key: 't',
            header: 'Title and text',
            cell: (r) => (
              <>
                <span className="font-semibold">{r.title}</span>
                <p className="line-clamp-2 max-w-xl text-xs text-muted">{r.text}</p>
              </>
            ),
          },
          { key: 'l', header: 'Locale', cell: (r) => r.locale },
          {
            key: 's',
            header: 'State',
            cell: (r) => <StatusBadge status={r.active ? 'ACTIVE' : 'PAUSED'} />,
          },
          {
            key: 'a',
            header: '',
            cell: (r) => (
              <Button
                size="sm"
                variant="ghost"
                loading={toggle.isPending && toggle.variables?.id === r.id}
                onClick={() => toggle.mutate(r)}
              >
                {r.active ? 'Disable' : 'Enable'}
                <span className="sr-only"> chunk {r.sourceId}</span>
              </Button>
            ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={page}
          pageSize={20}
          total={q.data.total}
          onPage={(n) => set({ page: String(n) })}
        />
      )}
    </div>
  );
}

function Faq() {
  const { values, set, page } = useUrlFilters({ q: '' });
  const params = { page, pageSize: 20, kind: 'FAQ', ...(values.q ? { q: values.q } : {}) };
  const q = useQuery({
    queryKey: [...ck.chunks, 'faq', params],
    queryFn: () => listChunks(params),
    placeholderData: (p) => p,
  });
  const [id, setId] = useState<string | null>(null);
  const [f, setF] = useState({ question: '', answer: '', locale: 'en', url: '' });
  const save = useAction(
    () =>
      saveFaq(id, {
        question: f.question,
        answer: f.answer,
        locale: f.locale,
        ...(f.url ? { url: f.url } : {}),
      }),
    {
      invalidate: [ck.chunks, ck.overview],
      success: (r) => (r.sanitized ? 'Saved (instruction-like text was removed)' : 'Saved'),
      onSuccess: () => {
        setId(null);
        setF({ question: '', answer: '', locale: 'en', url: '' });
      },
    },
  );
  const rm = useAction((cid: string) => deleteFaq(cid), {
    invalidate: [ck.chunks, ck.overview],
    success: 'Deleted',
  });
  const ok = f.question.trim().length >= 8 && f.answer.trim().length >= 10;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.2fr]">
      <Section
        title={id ? 'Edit FAQ' : 'Add FAQ'}
        hint="Shown to the assistant as a source. Write only facts you can stand behind; never include personal data."
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) save.mutate(undefined);
          }}
        >
          <TextField
            label="Question"
            value={f.question}
            onChange={(e) => setF({ ...f, question: e.target.value })}
            maxLength={300}
          />
          <TextAreaField
            label="Answer"
            value={f.answer}
            onChange={(e) => setF({ ...f, answer: e.target.value })}
            maxLength={1500}
            rows={5}
          />
          <SelectField
            label="Language"
            options={LANGS}
            value={f.locale}
            onChange={(e) => setF({ ...f, locale: e.target.value })}
          ></SelectField>
          <TextField
            label="Link shown as the citation (site path)"
            placeholder="/faqs"
            value={f.url}
            onChange={(e) => setF({ ...f, url: e.target.value })}
          />
          <div className="flex gap-2">
            <Button type="submit" disabled={!ok} loading={save.isPending}>
              {id ? 'Save changes' : 'Add FAQ'}
            </Button>
            {id && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setId(null);
                  setF({ question: '', answer: '', locale: 'en', url: '' });
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
      </Section>
      <div className="space-y-3">
        <SearchBox
          value={values.q}
          onChange={(v) => set({ q: v })}
          placeholder="Search FAQ chunks"
        />
        <DataTable<Chunk>
          caption="FAQ chunks"
          rows={q.data?.items}
          loading={q.isPending}
          error={q.error}
          onRetry={() => void q.refetch()}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 't',
              header: 'Question',
              cell: (r) => (
                <>
                  <span className="font-semibold">{r.title}</span>
                  {!r.admin && <span className="ml-2 text-xs text-muted">(from site FAQs)</span>}
                </>
              ),
            },
            {
              key: 'a',
              header: '',
              cell: (r) =>
                r.admin ? (
                  <span className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setId(r.id);
                        const m = /^Q: (.*) A: ([\s\S]*)$/.exec(r.text);
                        setF({
                          question: m?.[1] ?? r.title ?? '',
                          answer: m?.[2] ?? '',
                          locale: r.locale,
                          url: r.url ?? '',
                        });
                      }}
                    >
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => rm.mutate(r.id)}>
                      Delete
                    </Button>
                  </span>
                ) : null,
            },
          ]}
        />
        {q.data && (
          <Pagination
            page={page}
            pageSize={20}
            total={q.data.total}
            onPage={(n) => set({ page: String(n) })}
          />
        )}
      </div>
    </div>
  );
}

function SandboxTab() {
  const [prompt, setPrompt] = useState('');
  const [locale, setLocale] = useState('en');
  const m = useMutation({ mutationFn: () => runSandbox(prompt, locale), meta: { silent: true } });
  return (
    <div className="space-y-4">
      <Section
        title="Try a prompt"
        hint="Runs the live pipeline (screening, retrieval, model, output filter). Nothing is saved and no budget is used for refusals."
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (prompt.trim()) m.mutate();
          }}
        >
          <TextAreaField
            label="Prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            maxLength={1000}
          />
          <SelectField
            label="Language"
            options={LANGS}
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
          ></SelectField>
          <Button type="submit" loading={m.isPending} disabled={!prompt.trim()}>
            Run
          </Button>
        </form>
      </Section>
      {m.error && <ErrorState error={m.error} onRetry={() => m.mutate()} />}
      {m.data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Section title="Answer">
            <p className="mb-2 text-xs">
              <StatusBadge status={m.data.reply.behaviour.toUpperCase()} />{' '}
              <span className="ml-2 text-muted">
                {m.data.reply.model}
                {m.data.reply.simulated ? ' (simulated)' : ''} · {m.data.reply.tokens.in}/
                {m.data.reply.tokens.out} tokens
              </span>
            </p>
            <p className="whitespace-pre-wrap text-sm">{m.data.reply.text}</p>
            <p className="mt-3 text-xs text-muted">
              After redaction the model saw: “{m.data.reply.userMessageAfterRedaction}”
            </p>
            <p className="mt-2 text-xs">
              <strong>Citations:</strong>{' '}
              {m.data.reply.citations.map((c) => c.url).join(', ') || 'none'}
            </p>
            <pre className="mt-2 overflow-x-auto rounded bg-surface-blue p-2 text-xs">
              {JSON.stringify(m.data.reply.flags, null, 1)}
            </pre>
          </Section>
          <Section title="Retrieved chunks">
            <ol className="space-y-2 text-xs">
              {m.data.retrieved.map((r) => (
                <li key={r.id} className="rounded-lg border border-line p-2">
                  <div className="font-semibold">
                    {r.title}{' '}
                    <span className="font-normal text-muted">
                      ({r.kind}, {r.locale}) score {r.score} · coverage {r.coverage}
                    </span>
                  </div>
                  <p className="text-muted">{r.preview}</p>
                </li>
              ))}
            </ol>
            {m.data.retrieved.length === 0 && (
              <p className="text-sm text-muted">No chunk matched.</p>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}

function Feedback() {
  const q = useQuery({ queryKey: ck.stats, queryFn: getStats });
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <p className="text-sm text-muted">Loading…</p>;
  const s = q.data;
  return (
    <div className="space-y-4">
      <Section title={`Last ${s.days} days`}>
        <p className="text-sm">
          <strong>{s.up}</strong> helpful · <strong>{s.down}</strong> not helpful
          {s.helpfulRatio !== null && <> · {Math.round(s.helpfulRatio * 100)}% helpful</>}
        </p>
        <ul className="mt-3 flex flex-wrap gap-2 text-xs">
          {s.behaviours.map((b) => (
            <li key={b.behaviour} className="rounded-full border border-line px-3 py-1">
              {b.behaviour}: {b.count}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Recent “not helpful” ratings">
        {s.recentNegative.length === 0 ? (
          <p className="text-sm text-muted">None.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {s.recentNegative.map((r) => (
              <li key={r.messageId}>
                {formatDate(r.at)} · {r.behaviour ?? 'unknown'} · session <code>{r.session}</code>
                {r.reason ? ` · “${r.reason}”` : ''}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Transcripts() {
  const { values, set, page } = useUrlFilters({ open: '' });
  const q = useQuery({
    queryKey: [...ck.sessions, page],
    queryFn: () => listSessions({ page, pageSize: 20 }),
    placeholderData: (p) => p,
  });
  const t = useQuery({
    queryKey: [...ck.sessions, 'one', values.open],
    queryFn: () => getTranscript(values.open),
    enabled: !!values.open,
  });
  return (
    <div className="space-y-4">
      <Note tone="warn">
        Opening a transcript is audited. Content is masked; only sessions whose user consented store
        text at all.
      </Note>
      <DataTable<SessionRow>
        caption="Chat sessions"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          { key: 'i', header: 'Session', cell: (r) => <code className="text-xs">{r.id}</code> },
          { key: 's', header: 'Started', cell: (r) => formatDate(r.startedAt) },
          { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'm', header: 'Messages', cell: (r) => r.messages },
          { key: 'e', header: 'Escalations', cell: (r) => r.escalations },
          { key: 'c', header: 'Text saved', cell: (r) => (r.transcriptSaved ? 'Yes' : 'No') },
          {
            key: 'a',
            header: '',
            cell: (r) => (
              <Button
                size="sm"
                variant="ghost"
                disabled={!r.transcriptSaved}
                onClick={() => set({ open: r.id })}
              >
                View
              </Button>
            ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={page}
          pageSize={20}
          total={q.data.total}
          onPage={(n) => set({ page: String(n) })}
        />
      )}
      {values.open && (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-base font-bold">Transcript {values.open}</h2>
            <Button size="sm" variant="ghost" onClick={() => set({ open: '' })}>
              Close
            </Button>
          </div>
          {t.error ? (
            <ErrorState error={t.error} onRetry={() => void t.refetch()} />
          ) : !t.data ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : (
            <ol className="space-y-2 text-sm">
              {t.data.messages.map((m) => (
                <li key={m.id} className="rounded-lg border border-line p-2">
                  <span className="text-xs font-semibold">{m.role}</span>{' '}
                  <span className="text-xs text-muted">{formatDate(m.at)}</span>
                  <p className="whitespace-pre-wrap">{m.content}</p>
                  {m.feedback.length > 0 && (
                    <p className="text-xs text-muted">
                      Rating:{' '}
                      {m.feedback.map((f) => (f.rating > 0 ? 'helpful' : 'not helpful')).join(', ')}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}
    </div>
  );
}
