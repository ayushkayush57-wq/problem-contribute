-- CreateIndex
CREATE INDEX "attribution_records_attributed_at_idx" ON "attribution_records"("attributed_at");

-- CreateIndex
CREATE INDEX "click_events_occurred_at_idx" ON "click_events" USING BRIN ("occurred_at");

-- CreateIndex
CREATE INDEX "commissions_created_at_idx" ON "commissions"("created_at");

-- CreateIndex
CREATE INDEX "conversion_events_created_at_idx" ON "conversion_events"("created_at");

-- Work queue for "leads awaiting assignment" stays tiny however large the leads table grows.
CREATE INDEX leads_awaiting_assignment ON leads (created_at)
  WHERE assigned_user_id IS NULL AND status IN ('NEW','CONSENT_VERIFIED','QUALIFIED');
