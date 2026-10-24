-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_user_id_created_at_idx" ON "password_reset_tokens"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");

-- Retention: append-only tables whose rows legitimately expire may be deleted ONLY by the purge job,
-- which opts in per transaction (SET LOCAL app.retention_purge = 'on'). UPDATE stays forbidden, and
-- audit_logs / consent_records / ledgers / application+lead events are never purgeable by this route.
CREATE OR REPLACE FUNCTION forbid_mutation_unless_retention() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND coalesce(current_setting('app.retention_purge', true), '') = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% on % is not allowed (append-only table)', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS click_events_append_only ON click_events;
CREATE TRIGGER click_events_append_only BEFORE UPDATE OR DELETE ON click_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();
DROP TRIGGER IF EXISTS authentication_events_append_only ON authentication_events;
CREATE TRIGGER authentication_events_append_only BEFORE UPDATE OR DELETE ON authentication_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();
