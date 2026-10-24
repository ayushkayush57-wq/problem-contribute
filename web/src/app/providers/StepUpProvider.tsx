import { useEffect, useRef, useState, type ReactNode } from 'react';
import { setStepUpHandler, submitStepUp } from '@/lib/auth/session';
import { ApiError } from '@/lib/api/client';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';

/** Opens a TOTP prompt when the API answers 403 STEP_UP_REQUIRED, then the original request is replayed (see lib/api/client). */
export function StepUpProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const pending = useRef<{ resolve: (t: string | null) => void } | null>(null);

  useEffect(() => {
    setStepUpHandler(() => new Promise<string | null>((resolve) => {
      // one prompt at a time: a second concurrent step-up request is cancelled rather than stacked
      if (pending.current) { resolve(null); return; }
      pending.current = { resolve }; setCode(''); setErr(''); setOpen(true);
    }));
  }, []);
  const finish = (t: string | null) => { pending.current?.resolve(t); pending.current = null; setOpen(false); };
  const submit = async () => {
    setBusy(true); setErr('');
    try { finish(await submitStepUp(code)); }
    catch (e) { setErr(e instanceof ApiError && e.status === 401 ? 'That code is invalid or was already used. Wait for the next code and retry.' : 'Could not verify. Try again.'); }
    finally { setBusy(false); }
  };
  return (<>
    {children}
    <Modal open={open} onOpenChange={(o) => { if (!o) finish(null); }} title="Confirm it’s you" description="This action needs a fresh authenticator code.">
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-4">
        <TextField label="6-digit authenticator code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} pattern="\d{6}" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} error={err} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => finish(null)}>Cancel</Button><Button type="submit" loading={busy} disabled={code.length !== 6}>Verify</Button></div>
      </form>
    </Modal>
  </>);
}
