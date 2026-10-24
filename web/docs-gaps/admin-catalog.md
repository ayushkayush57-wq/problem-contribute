# Gaps: admin-catalog (catalog, partners, imports, exports, CMS)

Format: what / why / backend change needed.

- Product publish dry-run: no endpoint; UI replicates `assertPublishable` client-side (advisory). Max data age uses the 90-day default because the settings endpoint is outside this scope; insurance distribution switch cannot be checked. Needs: `GET /admin/products/:id/readiness`.
- Product revisions: list only, no snapshot/diff/restore. Needs snapshot read endpoint.
- Product list lacks loan/insurance summary and partner id. Cannot change category/partner after create (API rule). Clearing `partnerApplyUrl` is not possible from the UI (DTO rejects empty string, no null support).
- Categories: PUT ignores key/vertical/parentId; dup key (POST) and unknown id (PUT) return 500, UI shows a friendly guess. No GET by id, no delete. attributeSchema is not enforced server-side. Needs 409/404 mapping.
- Partners: no contract list/update/delete (shown from GET /:id); no audit endpoint; integration view hides whether secretRef/webhookSecret is set; kinds/adapters not discoverable (free text); offers cannot be listed outside GET /:id and the offer form needs a raw product id (no product lookup by partner); no Rejected->Draft route.
- Imports: only PARTNERS and PRODUCTS, CSV only (XLSX unsupported; UI tells users to export CSV UTF-8, client-side XLSX conversion is out of scope). Template filename is always template.csv server-side, so the client names files per kind. No column-metadata endpoint (hardcoded in import-schemas.ts), history has no paging/filter, errors.csv omits original values, no cancel, VALIDATING has no incremental progress. Uploader cannot commit their own import (second user needed).
- Exports: kinds LEADS/COMMISSIONS/PAYOUTS/CONVERSIONS only. download-url returns `{url, expiresInSeconds}` (absolute URL on PUBLIC_BASE_URL, token is the auth). No cancel/delete. List shows requester as truncated UUID.
- CMS: no preview endpoint (UI shows raw markdown, no renderer dependency); no revision snapshots; `type` and `ogImageMediaId` not editable after create; no author edit/delete; no FAQ delete or category list; FAQ create ignores `published`; redirects cannot be reactivated/edited; media has no list/delete/metadata endpoint (UI shows this session's uploads only); consent versions have no admin list/GET (purposes undiscoverable, no history).
- Cross-cutting: user ids appear as truncated UUIDs (no user lookup); no optimistic concurrency; admin route-level permission guards rely on nav gating plus per-action `Can` and server enforcement.
