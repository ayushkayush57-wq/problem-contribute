import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const PAGES = ['/', '/loans', '/products/dev-instant-personal-loan', '/products/dev-home-saver-loan', '/products/dev-family-health-cover', '/compare?slugs=dev-home-saver-loan,dev-green-home-loan', '/calculators/emi', '/compare?slugs=dev-instant-personal-loan,dev-salaried-flex-personal-loan', '/enquire/dev-instant-personal-loan', '/login', '/faqs', '/insurance/quote/health', '/insurance/quote/car', '/lenders', '/glossary', '/rates', '/rates/personal_loan', '/learn', '/calculators', '/calculators/prepayment', '/credit-score', '/check-eligibility', '/check-eligibility/personal', '/portal/login', '/partner/login', '/portal/register', '/admin/login', '/co-applicant/respond'];
for (const path of PAGES) {
  test(`a11y: ${path} has no serious/critical WCAG A/AA violations`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });
}
