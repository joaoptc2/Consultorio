ALTER TABLE "chat_messages" ADD COLUMN "delivery_status" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "delivery_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "delivery_error" jsonb;--> statement-breakpoint
-- Defensive: keep only the oldest message per (tenant, channel, external_id) before the unique index.
UPDATE "chat_messages" AS m SET "external_id" = NULL
WHERE m."external_id" IS NOT NULL AND EXISTS (
  SELECT 1 FROM "chat_messages" AS o
  WHERE o."tenant_id" = m."tenant_id" AND o."channel" = m."channel" AND o."external_id" = m."external_id"
    AND (o."created_at", o."id") < (m."created_at", m."id")
);--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_tenant_channel_external_uq" ON "chat_messages" USING btree ("tenant_id","channel","external_id") WHERE "chat_messages"."external_id" is not null;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_delivery_status_ck" CHECK ("chat_messages"."delivery_status" is null or "chat_messages"."delivery_status" in ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped'));