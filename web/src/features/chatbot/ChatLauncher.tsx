import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { chatKeys, getChatConfig } from './api';

const ChatPanel = lazy(() => import('./ChatPanel'));

/**
 * Floating assistant entry point. Only this button ships in the main bundle; the panel (and its code) is fetched the first
 * time it is opened. Hidden when the kill switch is off or the config call fails.
 */
export function ChatLauncher() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const cfg = useQuery({ queryKey: chatKeys.config, queryFn: getChatConfig, staleTime: 5 * 60_000, retry: false });
  if (!cfg.data?.enabled) return null;
  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => { setMounted(true); setOpen(true); }}
          aria-haspopup="dialog"
          aria-label="Open chat assistant"
          data-testid="chat-launcher"
          className="fixed bottom-4 right-4 z-40 flex h-12 items-center gap-2 rounded-full bg-brand px-4 text-sm font-semibold text-white shadow-pop hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <MessageCircle className="size-5" aria-hidden />Chat
        </button>
      )}
      {mounted && (
        <Suspense fallback={null}>
          <ChatPanel config={cfg.data} open={open} onOpenChange={setOpen} />
        </Suspense>
      )}
    </>
  );
}
