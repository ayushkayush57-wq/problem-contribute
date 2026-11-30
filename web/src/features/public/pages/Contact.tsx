import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Clock, Lock, MessageSquareText, PhoneCall, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { post } from '@/lib/api/client';
import { CONSENT_TEXT } from '@/components/public/RequestCallback';
import { Seo } from '../components/Seo';
import { BackButton, Container } from '../components/ui';
import './contact.css';

const TOPICS = [
  ['LOAN_ENQUIRY', 'Loan enquiry'],
  ['INSURANCE_ENQUIRY', 'Insurance enquiry'],
  ['ELIGIBILITY_HELP', 'Help with eligibility'],
  ['APPLICATION_HELP', 'Help with an application'],
  ['OTHER', 'Something else'],
] as const;

const PHONE = /^[6-9][0-9]{9}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Contact page: a callback request. The public /callbacks endpoint takes a phone number, topic and a short note;
 * name, email and the message travel in that note (capped at the endpoint's 300 characters).
 */
export default function Contact() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [topic, setTopic] = useState<string>('LOAN_ENQUIRY');
  const [message, setMessage] = useState('');
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState('');

  const m = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const note = [
        `Name: ${name.trim()}`,
        email.trim() && `Email: ${email.trim()}`,
        message.trim(),
      ]
        .filter(Boolean)
        .join(' | ')
        .slice(0, 300);
      return post<{ id: string }>('/callbacks', {
        phone: `+91${phone}`,
        topic,
        language: 'en',
        note,
        consent: true,
      });
    },
    onError: (e) =>
      setErr(e instanceof Error ? e.message : 'Could not send your request. Please try again.'),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!name.trim()) return setErr('Please enter your full name.');
    if (email.trim() && !EMAIL.test(email.trim()))
      return setErr('Please enter a valid email address.');
    if (!PHONE.test(phone)) return setErr('Please enter a valid 10-digit mobile number.');
    if (!consent) return setErr('Please agree to be contacted so we can call you back.');
    m.mutate();
  };

  return (
    <div className="ct-page">
      <Seo
        title="Contact a Loan Expert"
        description="Talk to a Fincaploan expert about personal, home, car or business loans and insurance. Request a free callback and get help comparing offers."
        canonical="/contact"
      />
      <section className="ct-hero">
        <Container className="pb-10 pt-8 sm:pt-10">
          <BackButton fallback="/" />
          <h1 className="mt-5 font-display text-4xl font-extrabold leading-[1.08] tracking-tight !text-[#0a1633] sm:text-6xl">
            Talk to a Loan Expert
          </h1>
          <p className="mt-5 max-w-3xl text-lg leading-relaxed text-[#2c3757] sm:text-xl">
            Tell us what you need. Share the loan or insurance you are looking for and the amount,
            and our team will call you back to help you compare offers and check your eligibility.
            Free, with no obligation to apply.
          </p>
        </Container>
      </section>

      <Container className="pb-16">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[0.95fr_1.05fr]">
          <div className="relative hidden overflow-hidden rounded-[28px] lg:block">
            <img
              src="/contact/expert.jpg"
              alt="Fincaploan expert helping a customer over a call"
              width={736}
              height={949}
              className="absolute inset-0 size-full object-cover object-top"
            />
            <div className="absolute inset-x-5 bottom-5 rounded-2xl bg-white/90 p-4 shadow-[0_10px_30px_rgb(10_22_51/.2)] backdrop-blur">
              <ul className="grid grid-cols-3 gap-3 text-center text-[13px] font-semibold text-[#1d2a4d]">
                <li className="flex flex-col items-center gap-1.5">
                  <PhoneCall className="size-5 text-[#1f5bff]" aria-hidden /> Free callback
                </li>
                <li className="flex flex-col items-center gap-1.5">
                  <Clock className="size-5 text-[#1f5bff]" aria-hidden /> Pick your topic
                </li>
                <li className="flex flex-col items-center gap-1.5">
                  <Lock className="size-5 text-[#1f5bff]" aria-hidden /> Data kept private
                </li>
              </ul>
            </div>
          </div>

          <div className="ct-form rounded-[28px] p-6 text-white sm:p-9">
            {m.isSuccess ? (
              <div className="flex h-full flex-col items-start justify-center py-10" role="status">
                <CheckCircle2 className="size-14 text-[#5ee9a0]" aria-hidden />
                <h2 className="mt-5 text-3xl font-extrabold !text-white">
                  Thank you, {name.split(' ')[0]}!
                </h2>
                <p className="mt-3 max-w-md text-lg leading-relaxed text-white/80">
                  Your request has been received. Our team will call you on +91 {phone} to help with
                  your {TOPICS.find((x) => x[0] === topic)?.[1].toLowerCase()}.
                </p>
                <Link
                  to="/loans"
                  className="mt-8 inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-bold text-[#0a1633] transition hover:-translate-y-0.5"
                >
                  Compare loans meanwhile
                </Link>
              </div>
            ) : (
              <form onSubmit={submit} noValidate className="space-y-5">
                <h2 className="sr-only">Request a callback</h2>
                <Field label="Full Name" required htmlFor="ct-name">
                  <input
                    id="ct-name"
                    className="ct-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Priya Sharma"
                    autoComplete="name"
                    maxLength={80}
                  />
                </Field>
                <Field label="Email" htmlFor="ct-email">
                  <input
                    id="ct-email"
                    type="email"
                    className="ct-input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    maxLength={100}
                  />
                </Field>
                <Field label="Mobile Number" required htmlFor="ct-phone">
                  <div className="ct-input ct-row">
                    <span className="flex shrink-0 items-center border-r border-white/15 px-4 text-sm font-semibold text-white/90">
                      🇮🇳 +91
                    </span>
                    <input
                      id="ct-phone"
                      inputMode="numeric"
                      className="min-w-0 flex-1 bg-transparent px-4 text-white outline-none placeholder:text-white/45"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="10-digit mobile number"
                      autoComplete="tel-national"
                    />
                  </div>
                </Field>
                <Field label="What do you need help with?" required htmlFor="ct-topic">
                  <select
                    id="ct-topic"
                    className="ct-input"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                  >
                    {TOPICS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Your Requirement" htmlFor="ct-msg">
                  <textarea
                    id="ct-msg"
                    rows={3}
                    className="ct-input h-auto resize-none py-3"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="e.g. Personal loan of ₹5 lakh for 3 years, salaried in Pune"
                    maxLength={200}
                  />
                </Field>
                <label className="flex items-start gap-3 text-sm leading-snug text-white/80">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 size-4 shrink-0 accent-[#5fd3ff]"
                  />
                  <span>
                    {CONSENT_TEXT} I agree to the{' '}
                    <Link to="/terms" className="font-semibold text-[#8fd8ff] hover:underline">
                      Terms
                    </Link>{' '}
                    and{' '}
                    <Link
                      to="/privacy-policy"
                      className="font-semibold text-[#8fd8ff] hover:underline"
                    >
                      Privacy Policy
                    </Link>
                    .
                  </span>
                </label>
                {err && (
                  <p
                    role="alert"
                    className="rounded-xl bg-[#ff5c7a]/15 px-4 py-2.5 text-sm font-semibold text-[#ffb3c1]"
                  >
                    {err}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={m.isPending}
                  className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[#1f5bff] py-3.5 text-base font-bold text-white shadow-[0_12px_28px_rgb(31_91_255/.45)] transition hover:bg-[#3d6dff] disabled:opacity-60"
                >
                  <PhoneCall className="size-5" aria-hidden />{' '}
                  {m.isPending ? 'Sending…' : 'Request a Callback'}
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            {
              icon: MessageSquareText,
              title: 'Common questions',
              text: 'Quick answers about loans, eligibility and your data.',
              to: '/faqs',
              cta: 'Read FAQs',
            },
            {
              icon: ShieldCheck,
              title: 'Raise a complaint',
              text: 'Not happy with something? Tell us and track it.',
              to: '/complaints',
              cta: 'Go to complaints',
            },
            {
              icon: PhoneCall,
              title: 'Check eligibility',
              text: 'See which lenders you may qualify with in minutes.',
              to: '/check-eligibility',
              cta: 'Check now',
            },
          ].map((c) => (
            <Link
              key={c.title}
              to={c.to}
              className="group flex gap-4 rounded-2xl bg-white p-5 shadow-[0_1px_2px_rgb(10_22_51/.04)] ring-1 ring-[#e6ecf6] transition hover:-translate-y-0.5 hover:shadow-[0_14px_30px_rgb(10_22_51/.1)]"
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#e8efff] text-[#1f5bff]">
                <c.icon className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block font-bold text-[#0a1633]">{c.title}</span>
                <span className="mt-0.5 block text-sm text-[#5a6788]">{c.text}</span>
                <span className="mt-2 block text-sm font-bold text-[#1f5bff] group-hover:underline">
                  {c.cta} →
                </span>
              </span>
            </Link>
          ))}
        </div>
      </Container>
    </div>
  );
}

function Field({
  label,
  required,
  htmlFor,
  children,
}: {
  label: string;
  required?: boolean;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-2 block text-base font-bold text-white">
        {label}
        {required && <span className="text-[#ff9db0]">*</span>}
      </label>
      {children}
    </div>
  );
}
