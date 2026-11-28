import * as D from '@radix-ui/react-dialog';
import { useMutation } from '@tanstack/react-query';
import { Bot, Loader2, PhoneCall, RotateCcw, Send, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '@/lib/api/client';
import {
  closeSession,
  escalate,
  looksSensitive,
  sendFeedback,
  sendMessage,
  setConsent,
  startSession,
  validPhone,
  type ChatAction,
  type ChatConfig,
  type ChatSession,
  type Citation,
} from './api';

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  actions?: ChatAction[];
  quick?: string[];
  simulated?: boolean;
  rating?: 1 | -1;
  error?: boolean;
}
/** The site is English-only: the widget and the assistant always use English. */
type Lang = 'en';

const L: Record<Lang, Record<string, string>> = {
  en: {
    title: 'Fincaploan assistant',
    send: 'Send',
    placeholder: 'Ask about loans or insurance',
    label: 'Your message',
    sources: 'Sources',
    human: 'Talk to a human',
    newChat: 'New chat',
    close: 'Close chat',
    thinking: 'Assistant is typing',
    save: 'Save this chat transcript (personal details masked)',
    warn: 'Looks like a PAN, Aadhaar, card number or OTP. Please do not share these; they are removed before processing.',
    helpful: 'Helpful',
    notHelpful: 'Not helpful',
    phone: 'Mobile number',
    callConsent:
      'I agree that Fincaploan may call me on this number about my enquiry. This is a service call I asked for.',
    request: 'Request callback',
    done: 'Callback requested. Reference',
    cancel: 'Cancel',
    retry: 'Something went wrong. Please try again.',
    tooMany:
      'You are sending messages too quickly or have reached the limit. Please wait, or request a callback.',
    ended: 'This chat has ended. Starting a new one.',
    welcome:
      'Hi! Ask me about loans, insurance, rates, documents or EMIs. I answer from published information and show my sources.',
  },
};
const STARTERS: Record<Lang, string[]> = {
  en: [
    'Which personal loan has the lowest interest rate?',
    'Documents needed for a home loan',
    'Which health insurance has the highest claim settlement ratio?',
    'What is an EMI?',
  ],
};

/** **bold** inside a line. Everything else stays plain text (no HTML is ever interpreted). */
function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      /^\*\*[^*]+\*\*$/.test(part) ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      ),
    );
}

/** Renders the assistant's light formatting: paragraphs, "- " bullets (two-space indent nests), "1. " lists, **bold**. */
export function FormattedReply({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { nested: boolean; ordered: boolean; text: string }[] = [];
  const flush = () => {
    if (!list.length) return;
    const ordered = list[0]!.ordered;
    const items: ReactNode[] = [];
    list.forEach((it, i) => {
      if (it.nested && items.length) return;
      const kids = [];
      for (let j = i + 1; j < list.length && list[j]!.nested; j++) kids.push(list[j]!);
      items.push(
        <li key={i}>
          {inline(it.text)}
          {kids.length > 0 && (
            <ul className="ml-4 list-[circle] space-y-0.5">
              {kids.map((k, n) => (
                <li key={n}>{inline(k.text)}</li>
              ))}
            </ul>
          )}
        </li>,
      );
    });
    const cls = 'ml-4 space-y-1 ' + (ordered ? 'list-decimal' : 'list-disc');
    blocks.push(
      ordered ? (
        <ol key={blocks.length} className={cls}>
          {items}
        </ol>
      ) : (
        <ul key={blocks.length} className={cls}>
          {items}
        </ul>
      ),
    );
    list = [];
  };
  for (const line of text.split('\n')) {
    const m = /^(\s*)(?:[-•]|(\d+)\.)\s+(.*)$/.exec(line);
    if (m) {
      list.push({ nested: m[1]!.length >= 2, ordered: !!m[2] && !m[1], text: m[3]! });
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="space-y-2 break-words">{blocks}</div>;
}
let uid = 0;
const nid = () => `m${++uid}`;

export default function ChatPanel({
  config,
  open,
  onOpenChange,
}: {
  config: ChatConfig;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const lang: Lang = 'en';
  const t = L[lang];
  const [session, setSession] = useState<ChatSession | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [save, setSave] = useState(false);
  const [err, setErr] = useState('');
  const [form, setForm] = useState(false);
  const [done, setDone] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const ensure = async (): Promise<ChatSession> =>
    session ??
    (async () => {
      const s = await startSession(lang, save);
      setSession(s);
      return s;
    })();
  const send = useMutation({
    meta: { silent: true },
    mutationFn: async (message: string) => {
      const run = async (s: ChatSession) => sendMessage(s, message, lang);
      try {
        return await run(await ensure());
      } catch (e) {
        if (e instanceof ApiError && (e.status === 404 || e.status === 410)) {
          setSession(null);
          setErr(t.ended!);
          const s = await startSession(lang, save);
          setSession(s);
          return run(s);
        }
        throw e;
      }
    },
    onSuccess: (r) => {
      setErr('');
      setMsgs((m) => [
        ...m,
        {
          id: r.message.id,
          role: 'assistant',
          content: r.message.content,
          citations: r.message.citations,
          actions: r.actions,
          quick: r.quickReplies,
          simulated: r.message.simulated,
        },
      ]);
    },
    onError: (e) => setErr(e instanceof ApiError && e.status === 429 ? t.tooMany! : t.retry!),
  });
  const submit = (raw: string) => {
    const v = raw.trim();
    if (!v || send.isPending) return;
    setMsgs((m) => [
      ...m,
      { id: nid(), role: 'user', content: looksSensitive(v) ? '[hidden: looked sensitive]' : v },
    ]);
    setText('');
    send.mutate(v);
  };
  const toggleSave = (v: boolean) => {
    setSave(v);
    if (session) void setConsent(session, v).catch(() => setErr(t.retry!));
  };
  const rate = (m: Msg, rating: 1 | -1) => {
    if (!session) return;
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, rating } : x)));
    void sendFeedback(session, m.id, rating).catch(() => undefined);
  };
  const reset = () => {
    if (session) void closeSession(session).catch(() => undefined);
    setSession(null);
    setMsgs([]);
    setErr('');
    setDone('');
    setForm(false);
  };

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [msgs, send.isPending, form, done]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  return (
    <D.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <D.Portal>
        <D.Content
          aria-describedby="chat-desc"
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
          data-testid="chat-panel"
          className="fixed bottom-0 right-0 z-50 flex h-[100dvh] w-full flex-col bg-surface shadow-pop outline-none sm:bottom-4 sm:right-4 sm:h-[min(640px,calc(100dvh-2rem))] sm:w-[380px] sm:rounded-3xl sm:border sm:border-line"
        >
          <header className="flex items-center justify-between gap-2 border-b border-line bg-brand-deep px-4 py-3 text-white sm:rounded-t-3xl">
            <D.Title
              className="flex items-center gap-2 text-sm font-bold"
              style={{ color: '#fff' }}
            >
              <Bot className="size-5" aria-hidden />
              {t.title}
            </D.Title>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={reset}
                className="flex size-9 items-center justify-center rounded-lg hover:bg-white/20"
                aria-label={t.newChat}
              >
                <RotateCcw className="size-4" aria-hidden />
              </button>
              <D.Close
                className="flex size-9 items-center justify-center rounded-lg hover:bg-white/20"
                aria-label={t.close}
              >
                <X className="size-5" aria-hidden />
              </D.Close>
            </div>
          </header>
          <D.Description
            id="chat-desc"
            className="border-b border-line bg-surface-blue px-3 py-2 text-xs text-ink"
          >
            {config.simulated && (
              <span
                className="mr-1 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-warning"
                data-testid="chat-sim-badge"
              >
                Simulated assistant
              </span>
            )}
            {config.disclosure}
          </D.Description>

          <div
            role="log"
            aria-live="polite"
            aria-label="Conversation"
            className="flex-1 space-y-3 overflow-y-auto px-3 py-3 text-sm"
          >
            <p className="rounded-2xl bg-surface-blue px-3.5 py-2.5 text-ink">{t.welcome}</p>
            {msgs.length === 0 && (
              <div className="flex flex-wrap gap-2">
                {STARTERS[lang].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => submit(q)}
                    className="rounded-full border border-line px-3 py-2 text-xs font-medium text-ink hover:border-brand/40 hover:bg-surface-blue"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
            {msgs.map((m, i) =>
              m.role === 'user' ? (
                <div
                  key={m.id}
                  className="ml-8 rounded-2xl rounded-br-md bg-gradient-to-r from-brand to-violet px-3.5 py-2.5 text-white"
                >
                  <span className="sr-only">You: </span>
                  {m.content}
                </div>
              ) : (
                <div
                  key={m.id}
                  className="mr-4 space-y-2 rounded-2xl rounded-bl-md border border-line bg-surface px-3.5 py-2.5 shadow-sm"
                >
                  <div>
                    <span className="sr-only">Assistant: </span>
                    <FormattedReply text={m.content} />
                  </div>
                  {m.citations && m.citations.length > 0 && (
                    <div className="text-xs">
                      <span className="font-semibold">{t.sources}: </span>
                      <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                        {m.citations.map((c, ci) => (
                          <li key={`${c.url}-${ci}`}>
                            <Link to={c.url} className="text-brand underline">
                              {c.ref ? `[${c.ref}] ` : ''}
                              {c.title}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {m.actions && m.actions.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {m.actions.map((a) =>
                        a.type === 'link' && a.url ? (
                          <Link
                            key={a.label}
                            to={a.url}
                            className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand hover:bg-surface-blue"
                          >
                            {a.label}
                          </Link>
                        ) : (
                          <button
                            key={a.label}
                            type="button"
                            onClick={() => setForm(true)}
                            className="flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            <PhoneCall className="size-3.5" aria-hidden />
                            {a.label}
                          </button>
                        ),
                      )}
                    </div>
                  )}
                  {m.quick && m.quick.length > 0 && i === msgs.length - 1 && (
                    <div className="flex flex-wrap gap-2">
                      {m.quick.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => (/talk to a human/i.test(q) ? setForm(true) : submit(q))}
                          className="rounded-full border border-line px-3 py-1 text-xs hover:bg-surface-blue"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-1" role="group" aria-label="Rate this answer">
                    <button
                      type="button"
                      aria-pressed={m.rating === 1}
                      aria-label={t.helpful}
                      onClick={() => rate(m, 1)}
                      className="rounded p-1.5 text-muted hover:bg-surface-blue aria-pressed:bg-surface-green aria-pressed:text-success"
                    >
                      <ThumbsUp className="size-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-pressed={m.rating === -1}
                      aria-label={t.notHelpful}
                      onClick={() => rate(m, -1)}
                      className="rounded p-1.5 text-muted hover:bg-surface-blue aria-pressed:bg-red-50 aria-pressed:text-danger"
                    >
                      <ThumbsDown className="size-4" aria-hidden />
                    </button>
                  </div>
                </div>
              ),
            )}
            {send.isPending && (
              <p className="flex items-center gap-2 text-xs text-muted" role="status">
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                {t.thinking}…
              </p>
            )}
            {err && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-danger">
                {err}
              </p>
            )}
            {form && !done && (
              <EscalateForm
                t={t}
                onCancel={() => setForm(false)}
                onSubmit={async (phone) => {
                  const s = await ensure();
                  const r = await escalate(s, { phone, consent: true });
                  setDone(r.callback.id);
                  setForm(false);
                }}
              />
            )}
            {done && (
              <p role="status" className="rounded-lg bg-surface-green px-3 py-2 text-xs">
                {t.done} <span className="font-mono">{done}</span>
              </p>
            )}
            <div ref={endRef} />
          </div>

          <div className="border-t border-line p-3">
            <label className="mb-2 flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={save}
                onChange={(e) => toggleSave(e.target.checked)}
                className="mt-0.5 size-4"
              />
              {t.save}
            </label>
            {looksSensitive(text) && (
              <p role="alert" className="mb-2 text-xs text-danger">
                {t.warn}
              </p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit(text);
              }}
              className="flex items-end gap-2"
            >
              <label htmlFor="chat-input" className="sr-only">
                {t.label}
              </label>
              <textarea
                id="chat-input"
                ref={inputRef}
                value={text}
                rows={2}
                maxLength={config.maxMessageChars}
                placeholder={t.placeholder}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submit(text);
                  }
                }}
                className="min-h-11 flex-1 resize-none rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
              />
              <button
                type="submit"
                disabled={send.isPending || !text.trim()}
                aria-label={t.send}
                className="flex size-11 items-center justify-center rounded-full bg-gradient-to-r from-brand to-violet text-white transition hover:brightness-110 disabled:opacity-50"
              >
                <Send className="size-5" aria-hidden />
              </button>
            </form>
            <button
              type="button"
              onClick={() => setForm(true)}
              className="mt-2 flex items-center gap-1 text-xs font-semibold text-brand underline"
            >
              <PhoneCall className="size-3.5" aria-hidden />
              {t.human}
            </button>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function EscalateForm({
  t,
  onSubmit,
  onCancel,
}: {
  t: Record<string, string>;
  onSubmit: (phone: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [phone, setPhone] = useState('');
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const valid = validPhone(phone) && ok;
  return (
    <form
      className="space-y-2 rounded-xl border border-line p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || busy) return;
        setBusy(true);
        setErr('');
        try {
          await onSubmit(phone.trim());
        } catch (x) {
          setErr(x instanceof Error ? x.message : t.retry!);
          setBusy(false);
        }
      }}
    >
      <label htmlFor="chat-phone" className="block text-xs font-semibold">
        {t.phone}
      </label>
      <input
        id="chat-phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink"
      />
      <label className="flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          checked={ok}
          onChange={(e) => setOk(e.target.checked)}
          className="mt-0.5 size-4"
        />
        {t.callConsent}
      </label>
      {err && (
        <p role="alert" className="text-xs text-danger">
          {err}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!valid || busy}
          className="h-10 rounded-lg bg-brand px-4 text-xs font-semibold text-white disabled:opacity-50"
        >
          {t.request}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-10 rounded-lg border border-line px-4 text-xs font-semibold"
        >
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
