# Influencer guide

Influencers use the same portal and tracking as affiliates (`AFFILIATE_GUIDE.md`) plus a content-approval workflow. Nothing is automatic: you are not enrolled in every campaign.

## Flow
1. **Register** as type INFLUENCER with at least one HTTPS social profile (platform, URL, followers), content category and accepted terms. Our team verifies **identity and social ownership** (both required) and a different person approves you; then you are ACTIVE.
2. **Discover** campaigns (`GET /portal/campaigns`): brief, dates, approved assets and promo terms, whether content approval is required.
3. **Apply** (`POST /portal/campaigns/:id/apply`) or accept an invitation. Our team approves or rejects; approval may set campaign-specific compensation (fixed, per conversion, or hybrid).
4. **Content approval (when the campaign requires it)** - submit drafts with `POST /portal/participations/:id/content {kind, contentRef, disclosureIncluded: true}`. The advertising/partnership **disclosure is mandatory**; submissions without it are refused. A reviewer approves, rejects or requests changes (with notes). Approval of content and authorisation of links are separate decisions, and **links are not issued until content is approved** on campaigns that require it.
5. **Links, QR codes, promo codes** - as for affiliates, but only for campaigns you are approved in.
6. **Publish** with the required disclosure and report the live URL (`POST /portal/content/:id/published-url`, HTTPS only).
7. **Tracking & validation** - clicks, attributed leads and qualified conversions are reported exactly as for affiliates; only validated conversions earn compensation, after the hold period.
8. **Payment** - commission/fixed fees follow the same ledger, hold, payout and dual-control process; payment status is visible under `/portal/payouts`.

## Rules to keep your account
Follow the campaign brief and creatives; keep the disclosure visible (ASCI-style guidelines apply); make no promise of approval, rate or premium that the approved material does not state; no purchased followers or automated traffic; do not share customers' personal data. If we remove you from a campaign your links stop working at once.

## Support
`/portal/tickets`.
