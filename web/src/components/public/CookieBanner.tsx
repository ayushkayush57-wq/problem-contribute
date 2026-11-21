import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCookieChoice, setCookieChoice } from '@/features/public/attribution';
import { forgetAnonId, track } from '@/lib/analytics';

export function CookieBanner() {
  const [show, setShow] = useState(() => getCookieChoice() === null);
  useEffect(() => {
    if (getCookieChoice() === 'accepted') setCookieChoice('accepted');
  }, []); // refresh cookie lifetime
  if (!show) return null;
  const choose = (c: 'accepted' | 'rejected') => {
    setCookieChoice(c);
    setShow(false);
    if (c === 'accepted') track('consent_given', { purpose: 'analytics' });
    else forgetAnonId();
  };
  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="cc-title"
      className="fixed bottom-3 left-3 right-3 z-50 mx-auto max-w-xl rounded-3xl border border-line bg-surface p-5 text-ink shadow-pop sm:p-6 md:left-6 md:right-auto"
    >
      <h2 id="cc-title" className="font-display text-base font-bold">
        Cookies and tracking
      </h2>
      <p className="mt-1 text-xs leading-snug sm:text-sm">
        With your permission we set a small cookie that lets partner referral links be recognised on
        return visits. Essential storage needed for the site to work is always used. See our{' '}
        <Link to="/privacy-policy" className="text-brand underline">
          privacy policy
        </Link>
        .
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => choose('accepted')}
          className="glow-btn h-11 rounded-full bg-gradient-to-r from-brand to-violet px-6 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.97]"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={() => choose('rejected')}
          className="h-11 rounded-full border border-line px-6 text-sm font-semibold text-ink transition hover:bg-surface-blue"
        >
          Reject
        </button>
      </div>
    </div>
  );
}
