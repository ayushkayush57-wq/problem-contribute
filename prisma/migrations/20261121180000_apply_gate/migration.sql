-- CreateTable
CREATE TABLE "apply_identities" (
    "id" UUID NOT NULL,
    "device_id" TEXT NOT NULL,
    "name_encrypted" TEXT,
    "email_encrypted" TEXT,
    "email_hash" TEXT,
    "consent_text" TEXT NOT NULL,
    "consent_version" INTEGER NOT NULL,
    "consent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consent_ip" TEXT,
    "consent_user_agent" TEXT,
    "product_id" UUID,
    "partner_id" UUID,
    "withdrawn_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "apply_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "apply_intents" (
    "id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "identity_id" UUID,
    "customer_id" UUID,
    "product_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "device_id" TEXT,
    "click_ref" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "apply_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "apply_clicks" (
    "id" BIGSERIAL NOT NULL,
    "public_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "vertical" "Vertical" NOT NULL,
    "identity_id" UUID,
    "customer_id" UUID,
    "device_id" TEXT,
    "click_ref" TEXT,
    "publisher_id" UUID,
    "campaign_id" UUID,
    "tracking_link_id" UUID,
    "ip" TEXT,
    "user_agent" TEXT,
    "device_class" TEXT,
    "destination_url" TEXT,
    "outcome" TEXT NOT NULL,
    "tracking_error" TEXT,
    "converted_at" TIMESTAMPTZ,
    "conversion_ref" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "apply_clicks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "apply_identities_device_id_idx" ON "apply_identities"("device_id");

-- CreateIndex
CREATE INDEX "apply_identities_email_hash_idx" ON "apply_identities"("email_hash");

-- CreateIndex
CREATE INDEX "apply_identities_consent_at_idx" ON "apply_identities"("consent_at");

-- CreateIndex
CREATE UNIQUE INDEX "apply_intents_token_hash_key" ON "apply_intents"("token_hash");

-- CreateIndex
CREATE INDEX "apply_intents_expires_at_idx" ON "apply_intents"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "apply_clicks_public_id_key" ON "apply_clicks"("public_id");

-- CreateIndex
CREATE INDEX "apply_clicks_created_at_idx" ON "apply_clicks"("created_at");

-- CreateIndex
CREATE INDEX "apply_clicks_product_id_created_at_idx" ON "apply_clicks"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "apply_clicks_publisher_id_created_at_idx" ON "apply_clicks"("publisher_id", "created_at");

-- CreateIndex
CREATE INDEX "apply_clicks_campaign_id_created_at_idx" ON "apply_clicks"("campaign_id", "created_at");

-- CreateIndex
CREATE INDEX "apply_clicks_identity_id_idx" ON "apply_clicks"("identity_id");

-- CreateIndex
CREATE INDEX "apply_clicks_customer_id_idx" ON "apply_clicks"("customer_id");

-- AddForeignKey
ALTER TABLE "apply_intents" ADD CONSTRAINT "apply_intents_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "apply_identities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "apply_clicks" ADD CONSTRAINT "apply_clicks_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "apply_identities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

