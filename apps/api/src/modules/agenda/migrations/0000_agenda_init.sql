CREATE TABLE "agenda_appointment_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"default_duration_min" integer DEFAULT 60 NOT NULL,
	"requires_confirmation" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agenda_appointments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid,
	"professional_id" uuid,
	"type_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"admission_at" timestamp with time zone,
	"location_id" uuid,
	"notes" text,
	"patient_notes" text,
	"status" text NOT NULL,
	"confirmed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"case_id" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"last_reminder_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"google_event_id" text,
	"google_calendar_id" text,
	"google_etag" text,
	"google_synced_at" timestamp with time zone,
	"sync_state" text DEFAULT 'disabled' NOT NULL,
	"sync_error" text,
	"sync_attempts" integer DEFAULT 0 NOT NULL,
	"sync_next_at" timestamp with time zone,
	"origin" text DEFAULT 'app' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agenda_appointments_time_ck" CHECK ("agenda_appointments"."ends_at" > "agenda_appointments"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "agenda_calendar_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"professional_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"google_calendar_id" text NOT NULL,
	"google_calendar_name" text,
	"sync_token" text,
	"channel_id" text,
	"channel_resource_id" text,
	"channel_token" text,
	"channel_expires_at" timestamp with time zone,
	"last_pull_at" timestamp with time zone,
	"last_full_sync_at" timestamp with time zone,
	"last_push_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"import_external" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agenda_external_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"calendar_link_id" uuid NOT NULL,
	"professional_id" uuid NOT NULL,
	"google_event_id" text NOT NULL,
	"title" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"google_etag" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agenda_google_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_user_id" uuid,
	"google_email" text,
	"refresh_token_enc" text,
	"access_token_enc" text,
	"token_expires_at" timestamp with time zone,
	"scopes" text,
	"status" text DEFAULT 'active' NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agenda_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"kind" text DEFAULT 'clinic' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agenda_oauth_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"nonce_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agenda_reminder_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"hours_before" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agenda_reschedule_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"message" text NOT NULL,
	"preferred_periods" text,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"resolution_note" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda_appointment_types" ADD CONSTRAINT "agenda_appointment_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_patient_id_users_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_professional_id_users_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_type_id_agenda_appointment_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."agenda_appointment_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_location_id_agenda_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."agenda_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_appointments" ADD CONSTRAINT "agenda_appointments_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_calendar_links" ADD CONSTRAINT "agenda_calendar_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_calendar_links" ADD CONSTRAINT "agenda_calendar_links_professional_id_users_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_calendar_links" ADD CONSTRAINT "agenda_calendar_links_connection_id_agenda_google_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."agenda_google_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_external_events" ADD CONSTRAINT "agenda_external_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_external_events" ADD CONSTRAINT "agenda_external_events_calendar_link_id_agenda_calendar_links_id_fk" FOREIGN KEY ("calendar_link_id") REFERENCES "public"."agenda_calendar_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_external_events" ADD CONSTRAINT "agenda_external_events_professional_id_users_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_google_connections" ADD CONSTRAINT "agenda_google_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_google_connections" ADD CONSTRAINT "agenda_google_connections_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_locations" ADD CONSTRAINT "agenda_locations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_oauth_states" ADD CONSTRAINT "agenda_oauth_states_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_oauth_states" ADD CONSTRAINT "agenda_oauth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_reminder_log" ADD CONSTRAINT "agenda_reminder_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_reminder_log" ADD CONSTRAINT "agenda_reminder_log_appointment_id_agenda_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."agenda_appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_reschedule_requests" ADD CONSTRAINT "agenda_reschedule_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_reschedule_requests" ADD CONSTRAINT "agenda_reschedule_requests_appointment_id_agenda_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."agenda_appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_reschedule_requests" ADD CONSTRAINT "agenda_reschedule_requests_patient_id_users_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_reschedule_requests" ADD CONSTRAINT "agenda_reschedule_requests_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agenda_appointment_types_tenant_idx" ON "agenda_appointment_types" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_appointment_types_tenant_name_uq" ON "agenda_appointment_types" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "agenda_appointments_tenant_idx" ON "agenda_appointments" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "agenda_appointments_tenant_starts_idx" ON "agenda_appointments" USING btree ("tenant_id","starts_at");--> statement-breakpoint
CREATE INDEX "agenda_appointments_professional_idx" ON "agenda_appointments" USING btree ("tenant_id","professional_id","starts_at");--> statement-breakpoint
CREATE INDEX "agenda_appointments_patient_idx" ON "agenda_appointments" USING btree ("tenant_id","patient_id","starts_at");--> statement-breakpoint
CREATE INDEX "agenda_appointments_google_event_idx" ON "agenda_appointments" USING btree ("tenant_id","google_event_id");--> statement-breakpoint
CREATE INDEX "agenda_appointments_sync_idx" ON "agenda_appointments" USING btree ("tenant_id","sync_state") WHERE "agenda_appointments"."sync_state" in ('pending', 'error');--> statement-breakpoint
CREATE INDEX "agenda_calendar_links_tenant_idx" ON "agenda_calendar_links" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_calendar_links_professional_uq" ON "agenda_calendar_links" USING btree ("tenant_id","professional_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_calendar_links_channel_uq" ON "agenda_calendar_links" USING btree ("channel_id") WHERE "agenda_calendar_links"."channel_id" is not null;--> statement-breakpoint
CREATE INDEX "agenda_calendar_links_connection_idx" ON "agenda_calendar_links" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "agenda_external_events_tenant_idx" ON "agenda_external_events" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "agenda_external_events_professional_idx" ON "agenda_external_events" USING btree ("tenant_id","professional_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_external_events_link_event_uq" ON "agenda_external_events" USING btree ("calendar_link_id","google_event_id");--> statement-breakpoint
CREATE INDEX "agenda_google_connections_tenant_idx" ON "agenda_google_connections" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_google_connections_owner_email_uq" ON "agenda_google_connections" USING btree ("tenant_id","owner_user_id","google_email");--> statement-breakpoint
CREATE INDEX "agenda_locations_tenant_idx" ON "agenda_locations" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_locations_tenant_name_uq" ON "agenda_locations" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "agenda_oauth_states_tenant_idx" ON "agenda_oauth_states" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_oauth_states_nonce_uq" ON "agenda_oauth_states" USING btree ("nonce_hash");--> statement-breakpoint
CREATE INDEX "agenda_reminder_log_tenant_idx" ON "agenda_reminder_log" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_reminder_log_uq" ON "agenda_reminder_log" USING btree ("appointment_id","hours_before","starts_at");--> statement-breakpoint
CREATE INDEX "agenda_reschedule_requests_tenant_idx" ON "agenda_reschedule_requests" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "agenda_reschedule_requests_appointment_idx" ON "agenda_reschedule_requests" USING btree ("appointment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_reschedule_requests_open_uq" ON "agenda_reschedule_requests" USING btree ("appointment_id") WHERE "agenda_reschedule_requests"."status" = 'open';