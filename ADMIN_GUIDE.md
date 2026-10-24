# Administrator guide

There is no browser UI yet; everything below is an API (see `API_DOCUMENTATION.md`, `docs/api/AUTHORIZATION_MATRIX.md`). A UI should be a thin client over these endpoints.

## First-time setup
1. Apply migrations (`prisma migrate deploy` from the `tools` image).
2. Create the first super admin with explicit credentials - no default exists: `ADMIN_EMAIL=... ADMIN_NAME=... ADMIN_PASSWORD='<long unique>' pnpm create-admin` (run from the `tools` image/CI job). MFA enrolment is forced at first login.
3. Publish consent texts (`POST /admin/consent-versions` for `LEAD_SUBMISSION`, `PARTNER_SHARING`, `MARKETING_COMMS`) - **supplied by counsel**. Until `LEAD_SUBMISSION` exists, lead capture answers 503 by design.
4. Create roles/users (`/admin/users`, `/admin/roles`), teams and routing rules (`/admin/teams`, `/admin/routing-rules`).
5. Leave the two compliance switches OFF until authorisations are on file (`/admin/settings`; changes need a second approver).

## Roles (system roles; custom roles can be built from the permission catalogue)
super_admin, security_admin, compliance_officer, read_only_auditor, partner_manager, partner_approver, product_manager, product_publisher, lead_manager, sales_manager, sales_agent, support_agent, support_manager, affiliate_manager, influencer_manager, marketing_manager, publisher_approver, finance_manager, finance_approver, payout_executor, content_editor, content_manager, seo_manager, data_steward, analyst, ops_engineer. A role can never grant a permission its grantor lacks; nobody changes their own roles.

## Who approves what (two people, always)
| Action | Maker | Checker |
|---|---|---|
| Sensitive setting (payout threshold, hold days, compliance switches) | settings:manage | approvals:decide + settings:manage |
| Partner go-live | partners:edit (submit) | partners:approve (not the submitter) |
| Integration activation | credentials:manage (configure) | integrations:activate (LIVE needs integrations:activate_live) |
| Product publication | products:edit (submit) | products:publish (not the submitter); stale data / missing disclaimers / partner not approved / insurance switch off block it |
| Campaign go-live | campaigns:create | campaigns:approve |
| Publisher approval | publishers:review | publishers:approve (not the reviewer) |
| Commission rule / manual adjustment | commissions:manage_rules / :adjust | approvals:decide + same permission |
| Payout | payouts:review | payouts:approve, then payouts:execute by a third person (setting `payouts.require_separate_executor`) |
| Bulk import | imports:manage (upload, dry run) | imports:commit (not the uploader) |
| Content | cms:edit | cms:review (not the author), then cms:publish (not the reviewer) |

## Daily work
- **Leads:** list/filter, reveal contact (counted, audited, capped at 300/day), notes, call log, follow-ups, status changes. Partner-decided statuses (accepted, approved, rejected, disbursed, issued) arrive from partner webhooks; a manual override needs `leads:override_partner_status` and written evidence (>= 10 chars) and is recorded as an override.
- **Assignment:** rules route by category/vertical/city/source/amount to a team; within a team the least-loaded agent under their cap is picked (ties round-robin). Manual and bulk reassignment are audited. Unassigned work: `GET /admin/leads?unassigned=true`.
- **Partners:** DRAFT -> PENDING_REVIEW -> APPROVED. Suspending a partner disables its integrations and hides its products immediately. Credentials are write-only; the API never returns them.
- **Products:** drafts are editable; published products are immutable - use `revise` to withdraw and correct. Every save is a revision.
- **Finance:** `GET /admin/finance/liability` (estimated / confirmed-held / payable / in-flight / paid, with definitions), `GET /admin/finance/reconciliation` (empty `issues` = books agree). Corrections are approved ledger adjustments, never edits.
- **Compliance:** privacy requests (`/admin/privacy-requests`), audit log and its integrity check (`GET /admin/audit-logs/verify`), data exports (purpose required, 24 h expiry).
- **Ops:** `GET /admin/system/status` (queue depth, dead letters, adapter readiness warnings), `GET /admin/integrations/health`, `GET /admin/webhook-events`, `GET /admin/reports/operations`.

## Things the system will refuse (by design)
Publishing without a source and recent verification date; showing insurance while the switch is off; sending personal data to a partner without the customer's sharing consent; paying commission on clicks, unattributed leads, internal-only "approvals", capped or over-budget conversions; marking a payout PAID without a signed provider callback; approving your own work.
