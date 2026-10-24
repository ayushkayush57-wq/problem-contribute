# Gaps: journeys (calculators, enquiry, customer login)

- Insurance premium calculator: `POST /calculators/premium` is a permanent 501 by design. No UI is built; the hub and term-cover result explain that premiums need an insurer quote.
- Web-form leads are not linked to a logged-in customer (POST /leads ignores Bearer) and there is no lead lookup by `reference`. Confirmation page shows the reference only. Backend change: link leads to `customerId` when a customer token is present, and/or add a public status lookup.
- No public category list: `/enquire?category=key` shows `titleCase(key)` as the label because the category name is not retrievable without a product.
- Customer OTP login returns 503 in production until an SMS adapter exists; UI reports this honestly. CORS does not expose `Retry-After`, so cooldown countdowns are fixed at the documented 30s.
- `/loans` (CTA target) is owned by the public-site agent.
