/**
 * Extension point for the credit-score module (CREDIT_BUREAU_SOFTPULL).
 *
 * The eligibility journey never asks for a PAN. When the credit module lands, it replaces this component with its own
 * separate, unticked consent step (purpose-specific text, versioned) and, only after the customer accepts it, collects
 * the PAN and calls its own endpoint. A bureau-verified score then reaches the engine through the backend
 * `ELIGIBILITY_CREDIT_SIGNAL` provider (see docs/e4-eligibility.md), never through this form.
 * `isValidPan` in ./inputs is available for that step.
 */
export function CreditConsentSlot() {
  return null;
}
