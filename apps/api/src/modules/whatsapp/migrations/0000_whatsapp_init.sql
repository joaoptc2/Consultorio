CREATE TABLE "whatsapp_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"business_id" text,
	"waba_id" text NOT NULL,
	"phone_number_id" text NOT NULL,
	"display_phone_number" text,
	"verified_name" text,
	"name_status" text,
	"quality_rating" text,
	"messaging_limit_tier" text,
	"access_token_enc" text,
	"token_last4" text,
	"token_expires_at" timestamp with time zone,
	"app_secret_enc" text,
	"verify_token_hash" text,
	"pin_enc" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_error" jsonb,
	"webhook_subscribed_at" timestamp with time zone,
	"webhook_verified_at" timestamp with time zone,
	"last_webhook_at" timestamp with time zone,
	"health_checked_at" timestamp with time zone,
	"connected_by" uuid,
	"connected_at" timestamp with time zone,
	"disconnected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_accounts_mode_ck" CHECK ("whatsapp_accounts"."mode" in ('manual', 'demo', 'embedded')),
	CONSTRAINT "whatsapp_accounts_status_ck" CHECK ("whatsapp_accounts"."status" in ('pending', 'active', 'disconnected', 'error', 'restricted'))
);
--> statement-breakpoint
CREATE TABLE "whatsapp_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"wa_id" text,
	"bsuid" text,
	"phone_e164" text,
	"profile_name" text,
	"last_inbound_at" timestamp with time zone,
	"last_outbound_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" uuid,
	"patient_id" uuid,
	"chat_message_id" uuid,
	"unmatched_id" uuid,
	"part" integer DEFAULT 0 NOT NULL,
	"direction" text NOT NULL,
	"wamid" text,
	"type" text NOT NULL,
	"template_key" text,
	"status" text NOT NULL,
	"error_code" text,
	"error_title" text,
	"error_detail" text,
	"pricing_category" text,
	"content" jsonb,
	"processed_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_messages_direction_ck" CHECK ("whatsapp_messages"."direction" in ('in', 'out'))
);
--> statement-breakpoint
CREATE TABLE "whatsapp_opt_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"phone_e164" text,
	"action" text NOT NULL,
	"source" text NOT NULL,
	"text_version" text,
	"text_sha256" text,
	"ip" text,
	"user_agent" text,
	"recorded_by" uuid,
	"method" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_opt_ins_action_ck" CHECK ("whatsapp_opt_ins"."action" in ('opt_in', 'opt_out'))
);
--> statement-breakpoint
CREATE TABLE "whatsapp_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"language" text DEFAULT 'pt_BR' NOT NULL,
	"category" text DEFAULT 'UTILITY' NOT NULL,
	"components" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"meta_template_id" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"rejected_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_unmatched" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" uuid,
	"wa_id" text,
	"bsuid" text,
	"profile_name" text,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_message_at" timestamp with time zone NOT NULL,
	"preview" text,
	"count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"linked_patient_id" uuid,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"auto_replied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_unmatched_status_ck" CHECK ("whatsapp_unmatched"."status" in ('open', 'linked', 'ignored'))
);
--> statement-breakpoint
ALTER TABLE "whatsapp_accounts" ADD CONSTRAINT "whatsapp_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_accounts" ADD CONSTRAINT "whatsapp_accounts_connected_by_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_contacts" ADD CONSTRAINT "whatsapp_contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_contacts" ADD CONSTRAINT "whatsapp_contacts_patient_id_users_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_account_id_whatsapp_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."whatsapp_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_patient_id_users_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_unmatched_id_whatsapp_unmatched_id_fk" FOREIGN KEY ("unmatched_id") REFERENCES "public"."whatsapp_unmatched"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_opt_ins" ADD CONSTRAINT "whatsapp_opt_ins_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_opt_ins" ADD CONSTRAINT "whatsapp_opt_ins_patient_id_users_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_opt_ins" ADD CONSTRAINT "whatsapp_opt_ins_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_templates" ADD CONSTRAINT "whatsapp_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_templates" ADD CONSTRAINT "whatsapp_templates_account_id_whatsapp_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."whatsapp_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_unmatched" ADD CONSTRAINT "whatsapp_unmatched_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_unmatched" ADD CONSTRAINT "whatsapp_unmatched_account_id_whatsapp_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."whatsapp_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_unmatched" ADD CONSTRAINT "whatsapp_unmatched_linked_patient_id_users_id_fk" FOREIGN KEY ("linked_patient_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_unmatched" ADD CONSTRAINT "whatsapp_unmatched_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_accounts_tenant_uq" ON "whatsapp_accounts" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_accounts_phone_number_id_uq" ON "whatsapp_accounts" USING btree ("phone_number_id");--> statement-breakpoint
CREATE INDEX "whatsapp_contacts_tenant_idx" ON "whatsapp_contacts" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_contacts_tenant_patient_uq" ON "whatsapp_contacts" USING btree ("tenant_id","patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_contacts_tenant_wa_id_uq" ON "whatsapp_contacts" USING btree ("tenant_id","wa_id") WHERE "whatsapp_contacts"."wa_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_contacts_tenant_bsuid_uq" ON "whatsapp_contacts" USING btree ("tenant_id","bsuid") WHERE "whatsapp_contacts"."bsuid" is not null;--> statement-breakpoint
CREATE INDEX "whatsapp_messages_tenant_idx" ON "whatsapp_messages" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_messages_wamid_uq" ON "whatsapp_messages" USING btree ("wamid") WHERE "whatsapp_messages"."wamid" is not null;--> statement-breakpoint
CREATE INDEX "whatsapp_messages_chat_idx" ON "whatsapp_messages" USING btree ("tenant_id","chat_message_id");--> statement-breakpoint
CREATE INDEX "whatsapp_messages_patient_idx" ON "whatsapp_messages" USING btree ("tenant_id","patient_id");--> statement-breakpoint
CREATE INDEX "whatsapp_messages_unmatched_idx" ON "whatsapp_messages" USING btree ("tenant_id","unmatched_id");--> statement-breakpoint
CREATE INDEX "whatsapp_opt_ins_tenant_idx" ON "whatsapp_opt_ins" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "whatsapp_opt_ins_patient_idx" ON "whatsapp_opt_ins" USING btree ("tenant_id","patient_id","created_at");--> statement-breakpoint
CREATE INDEX "whatsapp_templates_tenant_idx" ON "whatsapp_templates" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_templates_account_name_uq" ON "whatsapp_templates" USING btree ("account_id","name","language");--> statement-breakpoint
CREATE INDEX "whatsapp_unmatched_tenant_idx" ON "whatsapp_unmatched" USING btree ("tenant_id","status","last_message_at");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_unmatched_open_wa_id_uq" ON "whatsapp_unmatched" USING btree ("tenant_id","wa_id") WHERE "whatsapp_unmatched"."status" = 'open' and "whatsapp_unmatched"."wa_id" is not null;