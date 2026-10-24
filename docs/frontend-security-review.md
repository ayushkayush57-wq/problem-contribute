# Frontend security review

Scope: `web/`. Backend review lives in `docs/security/`. Authorisation is always enforced by the API; the SPA only hides UI.

## Session & tokens
- Access token (JWT, 10 min) is held **in memory only** (`lib/auth/session.ts`): not in localStorage/sessionStorage/cookies, so XSS cannot read a persisted token. Refresh token is an httpOnly, SameSite=Strict, path-scoped cookie set by the API.
- Boot: `POST /auth/refresh`; refresh is single-flight per tab and wrapped in `navigator.locks` across tabs because the API revokes the whole token family when one refresh cookie is presented twice.
- Rotation invalidates the previous access token immediately; a 401 triggers exactly one refresh + replay (`_retried`), then session loss clears the query cache.
- Logout and account switch call `queryClient.clear()` so cached customer/affiliate/staff data never leaks to the next user. Login responses differ per flow (raw vs `{data}`); `adoptTokenResponse` normalises them.
- **Deployment requirement:** the cookie is `SameSite=Strict; Path=/api/v1/auth` with no Domain. The SPA and API must be same-site; the shipped nginx config proxies `/api` on the SPA origin. No CSRF token exists server-side; same-site + body-only token delivery is the control.

## Step-up (MFA)
403 `detail.code === "STEP_UP_REQUIRED"` is detected centrally; a modal asks for a TOTP, calls `POST /auth/step-up`, swaps the token and replays the original request once. Cancelling surfaces the original 403. One prompt at a time.

## Authorisation (UX only)
`RequireAuth` (principal type) and `Can`/`useAuth().can` (permissions from `GET /admin/me`, a route added to the backend for this UI) hide pages and buttons. They are never relied upon: IDOR protection (customer/publisher scoping, 404-for-not-yours) is server-side. Admin routes are `noindex`.

## XSS & injection
- React escapes all API strings. The only HTML sink is the CMS `html` field, which the backend renders from markdown and sanitises (allow-listed tags, https images, `rel="noopener noreferrer nofollow"`). ESLint warns on any `dangerouslySetInnerHTML` use.
- QR SVGs from the API are rendered via `<img>` data/blob URLs, never inlined into the DOM.
- Outbound/inbound URLs: product `partnerApplyUrl` is https-only server-side; the SPA still validates scheme before navigation.
- CSV/XLSX produced in the browser go through `csvSafe` (prefixes `= + - @ \t \r` with `'`). The import preview parses only the first lines client-side; validation and commit are server-side.
- Uploads: client pre-checks size/extension for UX; the server sniffs magic bytes, scans and limits (5 MB docs, 2 MB images, 5 MB/5000-row CSV).

## Data exposure
- No secrets in `VITE_*`: the build config only carries API base URL, site URL and an environment label. Integration secrets are write-only in the API and never rendered.
- PII is masked by the API (`reveal-contact` is audited and capped); the SPA does not log tokens, OTPs, phone numbers or identity data. Error UIs show the `correlationId`, not stack traces.
- Wrong-password responses on `POST /portal/payout-profile` return 401; those calls opt out of refresh/logout handling.
- Query cache is partitioned by clearing on identity change; sensitive pages set `noindex`.

## Transport & headers
`web/nginx.conf.template` adds CSP (self + Google Fonts), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`. Source maps are produced for error tooling; do not serve them publicly in production (strip or restrict at the CDN).

## Dependency hygiene
`pnpm audit --prod` runs in CI (`web` job). `xlsx` (SheetJS npm build, known unpatched ReDoS/prototype-pollution advisories) was deliberately **not** added; spreadsheets must be exported to CSV because the backend accepts CSV only.

## Audit follow-up (adversarial backend audit)
- Customer OTP errors: `CustomerLogin.tsx` now treats 502 as well as 503 as "could not send the code, try again" (the backend returns a generic 502/503 for any SMS provider failure and never exposes provider detail); 429 keeps the cooldown message; 401 stays a single generic "invalid or expired code".
- Signed download links (`/api/v1/files/<token>`) are bearer credentials. The SPA must not log them, put them in analytics events or error reports, or render them into the DOM longer than needed; the API now redacts them from its own access logs.
- Verified server-side (no SPA change needed): case-variant `/ADMIN/**` paths are refused for non-staff tokens, so UI route guards remain a convenience only.

## Known residual risks
1. Same-site deployment is mandatory (see above); cross-site hosting will silently fail to refresh.
2. Cookie `Secure` is only set in `NODE_ENV=production` — never run production over http.
3. The CSP allows inline styles (Tailwind runtime + Radix); scripts are `self` only.
4. Cross-origin response headers (`x-request-id`, `Retry-After`) are not exposed by CORS; same-origin deployment avoids this.


## XLSX import assessment (insurance import work)
Decision: **no XLSX support; CSV (UTF-8) only.**
- `xlsx` (SheetJS npm build): known unpatched ReDoS and prototype-pollution advisories. Rejected.
- `exceljs@4.4.0`: evaluated in an isolated scratch project. `pnpm audit --prod --audit-level moderate` reported 1 moderate advisory (`uuid` < 11.1.1, missing buffer bounds check, GHSA-w5hq-g745-h8pq, path `exceljs>uuid`). Requirement was a clean audit, so it was not added to the repo. It would also still need our own zip-bomb limits (uncompressed size and entry count caps), macro/external-link rejection and formula-as-text handling, and is a large dependency tree for untrusted input.
- Mitigations in place instead: the backend refuses files starting with the zip magic bytes (`PK\x03\x04`) and any NUL byte with a message telling the admin to export CSV (UTF-8); the UI scans headers client-side and states the same. CSV cells beginning with `= + - @` are rejected at import for INSURANCE_PRODUCTS and escaped on every CSV output (templates, errors.csv, exports).
- Revisit when exceljs ships a release with `uuid >= 11.1.1` (or a pnpm override is acceptable to the security owner) and a spike covers zip-bomb caps and first-sheet-values-only parsing.
