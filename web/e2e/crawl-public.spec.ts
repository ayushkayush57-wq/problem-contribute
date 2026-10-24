import { test } from '@playwright/test';
import { crawl } from './crawl';

test('public routes render at phone, tablet and desktop widths', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => { try { localStorage.setItem('fp_cookie_choice', 'rejected'); } catch { /* ignore */ } });
  await crawl(page, 'public', [
    { path: '/', name: 'home', expect: /Find the loan/i },
    { path: '/loans', name: 'loans', expect: /Instant Personal Loan/ },
    { path: '/loans/home_loan', name: 'loans-home', expect: /Home/i },
    { path: '/insurance', name: 'insurance', expect: /Health|Term|not available/i },
    { path: '/products/dev-instant-personal-loan', name: 'product-loan', expect: /Instant Personal Loan/ },
    { path: '/products/dev-family-health-cover', name: 'product-insurance', expect: /Family Health/ },
    { path: '/compare?slugs=dev-instant-personal-loan,dev-salaried-flex-personal-loan', name: 'compare', expect: /Compare/i },
    { path: '/search?q=home', name: 'search', expect: /Home/ },
    { path: '/loans?q=personal&sort=rate_asc', name: 'filters', expect: /Personal/ },
    { path: '/calculators', name: 'calc-hub', expect: /calculator/i },
    { path: '/calculators/emi', name: 'calc-emi', expect: /EMI/ },
    { path: '/calculators/affordability', name: 'calc-afford', expect: /afford/i },
    { path: '/calculators/balance-transfer', name: 'calc-bt', expect: /transfer/i },
    { path: '/calculators/term-cover', name: 'calc-term', expect: /cover/i },
    { path: '/calculators/repayment-schedule', name: 'calc-schedule', expect: /schedule/i },
    { path: '/enquire/dev-instant-personal-loan', name: 'enquire', expect: /Enquire/ },
    { path: '/faqs', name: 'faqs' },
    { path: '/about', name: 'about', allow: [404] },
    { path: '/privacy-policy', name: 'privacy', allow: [404] },
    { path: '/terms', name: 'terms', allow: [404] },
    { path: '/contact', name: 'contact', allow: [404] },
    { path: '/some/unknown/page', name: 'not-found', allow: [404] },
    { path: '/login', name: 'login', expect: /mobile/i },
    { path: '/portal/login', name: 'portal-login' },
    { path: '/portal/register', name: 'portal-register' },
    { path: '/admin/login', name: 'admin-login' },
  ]);
});
