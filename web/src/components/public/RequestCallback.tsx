import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { PhoneCall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/primitives';
import { post } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { buildSlots } from '@/lib/callbackSlots';

export interface RequestCallbackProps {
  /** Product the customer is looking at; recorded with the request so the agent has context. */
  productSlug?: string;
  /** Preselected topic. */
  topic?: 'LOAN_ENQUIRY' | 'INSURANCE_ENQUIRY' | 'APPLICATION_HELP' | 'ELIGIBILITY_HELP' | 'OTHER';
  label?: string;
  className?: string;
  variant?: 'primary' | 'outline' | 'ghost' | 'accent';
}

const TOPICS = [
  ['LOAN_ENQUIRY', 'Loan enquiry'],
  ['INSURANCE_ENQUIRY', 'Insurance enquiry'],
  ['ELIGIBILITY_HELP', 'Help with eligibility'],
  ['APPLICATION_HELP', 'Help with an application'],
  ['OTHER', 'Something else'],
] as const;
const LANGS = [
  ['en', 'English'],
  ['hi', 'Hindi'],
  ['ta', 'Tamil'],
  ['te', 'Telugu'],
  ['kn', 'Kannada'],
  ['ml', 'Malayalam'],
  ['mr', 'Marathi'],
  ['gu', 'Gujarati'],
  ['bn', 'Bengali'],
  ['pa', 'Punjabi'],
  ['or', 'Odia'],
] as const;
export const CONSENT_TEXT =
  'I ask Fincaploan to call me on this number about my enquiry. This is a service call I requested; it will not be used for marketing unless I separately agree.';

/** Shared "Request a callback" entry point. Self-contained: import and drop it on any page. */
export default function RequestCallback({
  productSlug,
  topic = 'LOAN_ENQUIRY',
  label = 'Request a callback',
  className,
  variant = 'outline',
}: RequestCallbackProps) {
  const { principal } = useAuth();
  const isCustomer = principal?.type === 'CUSTOMER';
  const [open, setOpen] = useState(false);
  const slots = useMemo(() => (open ? buildSlots() : []), [open]);
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState('en');
  const [slot, setSlot] = useState('ASAP');
  const [t, setT] = useState<string>(topic);
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState('');
  const m = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const w = slots.find((s) => s.value === slot);
      const body = {
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        language,
        topic: t,
        productSlug,
        consent: true,
        ...(w ? { windowStart: w.windowStart, windowEnd: w.windowEnd } : {}),
      };
      return post<{ id: string; note: string; windowStart: string | null }>(
        isCustomer ? '/me/callbacks' : '/callbacks',
        body,
      );
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Could not request a callback'),
  });
  const phoneOk =
    /^(\+?91)?[6-9]\d{9}$/.test(phone.replace(/[\s-]/g, '')) || (isCustomer && !phone.trim());
  const reset = (o: boolean) => {
    setOpen(o);
    if (!o) {
      m.reset();
      setErr('');
      setConsent(false);
    }
  };
  return (
    <>
      <Button type="button" variant={variant} className={className} onClick={() => setOpen(true)}>
        <PhoneCall className="size-4" aria-hidden />
        {label}
      </Button>
      <Modal
        open={open}
        onOpenChange={reset}
        title="Request a callback"
        description="Tell us when to call. Calls happen between 9:00 and 20:00 IST."
      >
        {m.data ? (
          <div role="status" className="space-y-3 text-sm">
            <p className="font-semibold text-ink">Your callback request is in.</p>
            <p>
              Reference <span className="font-mono">{m.data.id}</span>.{' '}
              {m.data.windowStart
                ? 'We will call in the time you chose.'
                : 'We will call you as soon as an agent is free during service hours.'}
            </p>
            <p className="text-xs text-muted">{m.data.note}</p>
            <Button onClick={() => reset(false)}>Done</Button>
          </div>
        ) : (
          <form
            className="space-y-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              setErr('');
              if (phoneOk && consent) m.mutate();
            }}
          >
            <TextField
              label={
                isCustomer
                  ? 'Mobile number (leave blank to use your account number)'
                  : 'Mobile number'
              }
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              error={phone && !phoneOk ? 'Enter a valid 10-digit Indian mobile number' : undefined}
            />
            <SelectField
              label="Language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              options={LANGS.map(([v, l]) => ({ value: v, label: l }))}
            />
            <SelectField
              label="Topic"
              value={t}
              onChange={(e) => setT(e.target.value)}
              options={TOPICS.map(([v, l]) => ({ value: v, label: l }))}
            />
            <SelectField
              label="When should we call?"
              value={slot}
              onChange={(e) => setSlot(e.target.value)}
              options={[
                { value: 'ASAP', label: 'As soon as possible (service hours)' },
                ...slots.map((s) => ({ value: s.value, label: s.label })),
              ]}
            />
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-5"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>{CONSENT_TEXT}</span>
            </label>
            {err && (
              <p role="alert" className="text-sm text-danger">
                {err}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => reset(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                loading={m.isPending}
                disabled={!phoneOk || !consent || (!isCustomer && !phone.trim())}
              >
                Request callback
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
