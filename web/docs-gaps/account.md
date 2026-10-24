# Gaps: customer account

- Saved comparisons: no endpoint exists. Not built, not faked.
- Saved products: `/me/saved-products` returns only `{slug,name}`; cards need one `GET /products/:slug` per item (no batch endpoint).
- Applications: no product/provider info, no per-application timeline or `updatedAt`, no `GET /me/applications/:id`, no customer document download/delete, no document rejection reason. The stepper shows current position only.
- Enquiries: leads from the public form are not linked to the customer, so `/me/leads` may be empty for them.
- Profile: fields can be changed but not cleared (PATCH validates 2-100 / 2-80); phone and email-verification flows do not exist.
- Privacy: no request detail or resolution text (`GET /me/privacy-requests/:id`). No endpoint lists consent purposes, so MARKETING_COMMS and PARTNER_SHARING are hard-coded; other recorded purposes are shown read-only.
- Support tickets: `/me/tickets` contract taken from docs/_parts/D-crm-ops-system.md section 8; the ticket list has no pagination and `RESOLVED` status is not distinguished from closed for replies (only CLOSED blocks replies, per API 409).
- Notification preferences: only one pair per PUT; absent rows default to enabled (merged client-side). SECURITY category not shown.
