# admin-growth gaps (backend changes needed)

- Tracking links: no admin list/read endpoint. UI offers "revoke by link id" only. Need `GET /admin/campaigns/:id/links` (+ per-publisher).
- Payout profile: no admin read (method, beneficiary last4, version, verification state). `POST /admin/payout-profiles/:publisherId/verify` is a blind decision. Need `GET /admin/payout-profiles/:publisherId`.
- Payouts: no `GET /admin/payouts/:id`, no publisher name / profile snapshot in rows, no failure reason / UTR, no batch list. Names are joined client-side from the first 100 publishers (short id fallback beyond that).
- Campaigns: no list search by name/code or date; products on a campaign returned as ids only (names unavailable for saved selection); landing pages/creatives cannot be edited, removed or approved after creation; send-back reason is not stored; no category picker used (categoryId omitted from create form).
- Conversions list: no date, lead, source filters. Commissions list: no date/amount filters.
- Commission rules: no edit/deactivate, no pending-proposal view (use Approvals), ending a rule bypasses maker-checker.
- Approvals: ids only for requester/decider (no user names); no type/requester filter.
- Publisher: no profile edit, legalName/phone/reviewer not exposed, no move back to VERIFICATION_PENDING; ledger fixed to last 200 entries.
- Participant `terms` is untyped JSON; only `fixedPerConversionMinor` is honoured and the UI only edits that key.
- Attribution report response shape is undocumented, so the UI shows raw JSON.
- Typecheck note (not this area): src/features/account/notifications.test.ts and admin-catalog/PartnerDetail.tsx currently have TS errors.
