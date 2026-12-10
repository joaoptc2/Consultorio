CREATE TABLE "journey_case_exam_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"attached_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_case_exams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"instructions" text,
	"required" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"rejection_reason" text,
	"submitted_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_case_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"kind" text NOT NULL,
	"offset_days" integer,
	"due_at" timestamp with time zone,
	"manual_date" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'upcoming' NOT NULL,
	"status_locked" boolean DEFAULT false NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_case_task_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"attached_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_case_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"phase" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"content" text,
	"estimated_minutes" integer,
	"due_offset_days" integer,
	"due_at" timestamp with time zone,
	"manual_date" boolean DEFAULT false NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"upload_category" text,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"reminder_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"procedure_id" uuid,
	"template_id" uuid,
	"procedure_name" text NOT NULL,
	"surgeon_id" uuid,
	"status" text DEFAULT 'evaluation' NOT NULL,
	"surgery_at" timestamp with time zone,
	"admission_time" text,
	"location" text,
	"next_step_note" text,
	"surgery_appointment_id" uuid,
	"created_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_procedures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"default_template_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_template_exams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"instructions" text,
	"required" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_template_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"kind" text NOT NULL,
	"offset_days" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_template_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"phase" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"content" text,
	"estimated_minutes" integer,
	"due_offset_days" integer,
	"required" boolean DEFAULT false NOT NULL,
	"upload_category" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "journey_case_exam_files" ADD CONSTRAINT "journey_case_exam_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_exam_files" ADD CONSTRAINT "journey_case_exam_files_exam_id_journey_case_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."journey_case_exams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_exam_files" ADD CONSTRAINT "journey_case_exam_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_exam_files" ADD CONSTRAINT "journey_case_exam_files_attached_by_users_id_fk" FOREIGN KEY ("attached_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_exams" ADD CONSTRAINT "journey_case_exams_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_exams" ADD CONSTRAINT "journey_case_exams_case_id_journey_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."journey_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_exams" ADD CONSTRAINT "journey_case_exams_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_stages" ADD CONSTRAINT "journey_case_stages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_stages" ADD CONSTRAINT "journey_case_stages_case_id_journey_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."journey_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_task_files" ADD CONSTRAINT "journey_case_task_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_task_files" ADD CONSTRAINT "journey_case_task_files_task_id_journey_case_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."journey_case_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_task_files" ADD CONSTRAINT "journey_case_task_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_task_files" ADD CONSTRAINT "journey_case_task_files_attached_by_users_id_fk" FOREIGN KEY ("attached_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_tasks" ADD CONSTRAINT "journey_case_tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_tasks" ADD CONSTRAINT "journey_case_tasks_case_id_journey_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."journey_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_case_tasks" ADD CONSTRAINT "journey_case_tasks_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_cases" ADD CONSTRAINT "journey_cases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_cases" ADD CONSTRAINT "journey_cases_patient_id_users_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_cases" ADD CONSTRAINT "journey_cases_procedure_id_journey_procedures_id_fk" FOREIGN KEY ("procedure_id") REFERENCES "public"."journey_procedures"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_cases" ADD CONSTRAINT "journey_cases_template_id_journey_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."journey_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_cases" ADD CONSTRAINT "journey_cases_surgeon_id_users_id_fk" FOREIGN KEY ("surgeon_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_cases" ADD CONSTRAINT "journey_cases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_procedures" ADD CONSTRAINT "journey_procedures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_procedures" ADD CONSTRAINT "journey_procedures_default_template_id_journey_templates_id_fk" FOREIGN KEY ("default_template_id") REFERENCES "public"."journey_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_template_exams" ADD CONSTRAINT "journey_template_exams_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_template_exams" ADD CONSTRAINT "journey_template_exams_template_id_journey_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."journey_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_template_stages" ADD CONSTRAINT "journey_template_stages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_template_stages" ADD CONSTRAINT "journey_template_stages_template_id_journey_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."journey_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_template_tasks" ADD CONSTRAINT "journey_template_tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_template_tasks" ADD CONSTRAINT "journey_template_tasks_template_id_journey_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."journey_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_templates" ADD CONSTRAINT "journey_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journey_case_exam_files_tenant_idx" ON "journey_case_exam_files" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journey_case_exam_files_uq" ON "journey_case_exam_files" USING btree ("exam_id","file_id");--> statement-breakpoint
CREATE INDEX "journey_case_exams_tenant_idx" ON "journey_case_exams" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_case_exams_case_idx" ON "journey_case_exams" USING btree ("case_id","sort_order");--> statement-breakpoint
CREATE INDEX "journey_case_exams_tenant_status_idx" ON "journey_case_exams" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "journey_case_stages_tenant_idx" ON "journey_case_stages" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_case_stages_case_idx" ON "journey_case_stages" USING btree ("case_id","sort_order");--> statement-breakpoint
CREATE INDEX "journey_case_task_files_tenant_idx" ON "journey_case_task_files" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journey_case_task_files_uq" ON "journey_case_task_files" USING btree ("task_id","file_id");--> statement-breakpoint
CREATE INDEX "journey_case_tasks_tenant_idx" ON "journey_case_tasks" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_case_tasks_case_idx" ON "journey_case_tasks" USING btree ("case_id","phase","sort_order");--> statement-breakpoint
CREATE INDEX "journey_case_tasks_tenant_due_idx" ON "journey_case_tasks" USING btree ("tenant_id","due_at");--> statement-breakpoint
CREATE INDEX "journey_cases_tenant_idx" ON "journey_cases" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_cases_tenant_patient_idx" ON "journey_cases" USING btree ("tenant_id","patient_id");--> statement-breakpoint
CREATE INDEX "journey_cases_tenant_status_surgery_idx" ON "journey_cases" USING btree ("tenant_id","status","surgery_at");--> statement-breakpoint
CREATE UNIQUE INDEX "journey_cases_one_active_uq" ON "journey_cases" USING btree ("tenant_id","patient_id") WHERE "journey_cases"."status" not in ('completed', 'cancelled');--> statement-breakpoint
CREATE INDEX "journey_procedures_tenant_idx" ON "journey_procedures" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_template_exams_tenant_idx" ON "journey_template_exams" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_template_exams_template_idx" ON "journey_template_exams" USING btree ("template_id","sort_order");--> statement-breakpoint
CREATE INDEX "journey_template_stages_tenant_idx" ON "journey_template_stages" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_template_stages_template_idx" ON "journey_template_stages" USING btree ("template_id","sort_order");--> statement-breakpoint
CREATE INDEX "journey_template_tasks_tenant_idx" ON "journey_template_tasks" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "journey_template_tasks_template_idx" ON "journey_template_tasks" USING btree ("template_id","phase","sort_order");--> statement-breakpoint
CREATE INDEX "journey_templates_tenant_idx" ON "journey_templates" USING btree ("tenant_id");