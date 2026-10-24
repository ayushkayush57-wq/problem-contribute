# Public site gaps

- No public categories endpoint: `CATEGORY_CATALOG` (features/public/categories.ts) is hard-coded (incl. `motor_insurance`, which may not exist in the backend); needs `GET /categories` (key, name, vertical, counts, attributeSchema).
- No public flag for `compliance.insurance_distribution_enabled`: Insurance nav/pages always render and show 'Insurance products are not available right now' when the list is empty. Needs a public config endpoint.
- Sitemap and CMS `seo.canonical`/`breadcrumbs[].path` emit `/<slug>` but the SPA renders CMS pages at `/content/<slug>`; SPA rewrites canonical/breadcrumbs to `/content/...`. Backend should emit `/content/<slug>` (or the lead should add root-level CMS routing).
- No content listing/search: Home "Learn" block probes a fixed list of guess slugs (`guides/...`) and shows only those that exist. Needs `GET /content?type=ARTICLE`.
- No search endpoint beyond `GET /products?q=` (name substring only); no content/provider search.
- No batch product fetch: compare tray stores name/category only; saved products page must call per-slug.
- Dedicated About/Privacy/Terms/Contact content depends on CMS pages with slugs `about`, `privacy-policy`, `terms`, `contact`; until created, an honest 'content coming soon' state is shown. No contact details exist in any API.
- No provider logos/images, ratings or "featured" flag; featured = first 6 in editorial order.
- Cross-agent contracts assumed: `/login?next=<path>` (journeys), `/enquire/:slug` (journeys), `/calculators/{emi,affordability,balance-transfer,term-cover}` with `/calculators/emi?amount=<rupees>&rate=<percent>&tenure=<months>` prefill, `/portal/login`, `/account`.
