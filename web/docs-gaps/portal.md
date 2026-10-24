# Portal gaps

- No list endpoint for content submissions (`GET /portal/participations/:id/content`). The Content page keeps submissions made in this browser session in the query cache only; review status/notes and approval are never refreshed. Backend: add a list endpoint returning status, reviewNotes, publishedUrl.
- No KYC/document upload or per-verification rejection reason; `/portal/me` hides `statusReason`, email, legalName, socialProfiles. The Verification page says upload is unsupported. Backend: expose statusReason and a document-upload flow.
- Minimum payout threshold is not exposed (`payouts.min_threshold_minor`). The UI cannot pre-validate; the server rejects with 409. Backend: add `minPayoutMinor` to `GET /portal/balance`.
- Payout `decisionNote` (rejection/failure reason) is not returned by `GET /portal/payouts`.
- `GET /portal/campaigns` returns product IDs only (no names), so the link generator shows "Product N (id)". Backend: return `{id,name,slug}`.
- Campaign list is unpaginated and not limited to invited campaigns; only ACTIVE/SCHEDULED. Campaign filters on reports/commissions therefore cannot name completed campaigns (falls back to a short id).
- Links list has no click stats; reports have no per-day or per-link breakdown, so the dashboard shows totals and funnel only.
- Marketing consent (`MARKETING_COMMS`) can only be changed through customer `/me/consents`; portal users have no endpoint, so the notification page can only explain this.
- Link and QR creation response `url` depends on `PUBLIC_BASE_URL`; `/r/*` must be proxied to the backend at that origin.
- No email-verification step after registration (backend by design); success page states this.
- No endpoint to change payout profile without a password (intended) nor to read the full masked account.
