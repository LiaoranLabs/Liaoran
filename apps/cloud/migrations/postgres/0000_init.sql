-- Run with a migration role allowed to create/grant roles. The Worker switches
-- to this restricted role in every transaction, including local development.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'liaoran_app') THEN
    CREATE ROLE liaoran_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'liaoran_app' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolcanlogin)) THEN
    RAISE EXCEPTION 'liaoran_app must be a restricted NOLOGIN role';
  END IF;
END $$;
GRANT liaoran_app TO CURRENT_USER;
--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_provider_events" (
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"processed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_provider_events_provider_event_id_pk" PRIMARY KEY("provider","event_id")
);
--> statement-breakpoint
CREATE TABLE "billing_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_customer_id" text,
	"provider_subscription_id" text NOT NULL,
	"provider_product_id" text,
	"plan" text NOT NULL,
	"status" text NOT NULL,
	"current_period_start" timestamp with time zone NOT NULL,
	"current_period_end" timestamp with time zone NOT NULL,
	"environment" text NOT NULL,
	"raw_status_json" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_installation_owners" (
	"device_id" text PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"current_token" text NOT NULL,
	"claim_id" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"image" text,
	"do_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "user_entitlements" (
	"user_id" text PRIMARY KEY NOT NULL,
	"plan" text DEFAULT 'free' NOT NULL,
	"current_period_start" timestamp with time zone NOT NULL,
	"current_period_end" timestamp with time zone NOT NULL,
	"override_json" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_usage_snapshots" (
	"user_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"plan" text NOT NULL,
	"ai_credits_used" double precision DEFAULT 0 NOT NULL,
	"ai_input_tokens" bigint DEFAULT 0 NOT NULL,
	"ai_output_tokens" bigint DEFAULT 0 NOT NULL,
	"ai_cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"ai_cost" double precision DEFAULT 0 NOT NULL,
	"ai_run_count" integer DEFAULT 0 NOT NULL,
	"workspace_bytes_snapshot" bigint DEFAULT 0 NOT NULL,
	"workspace_snapshot_at" timestamp with time zone,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "user_usage_snapshots_user_id_period_start_period_end_pk" PRIMARY KEY("user_id","period_start","period_end")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_tasks" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"agent_id" text NOT NULL,
	"task_id" text,
	"kind" text DEFAULT 'task' NOT NULL,
	"trigger_comment_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"summary" text,
	"run_summary" text,
	"error" text,
	"logs" text,
	"started_at" text,
	"completed_at" text,
	"total_input_tokens" bigint DEFAULT 0,
	"total_output_tokens" bigint DEFAULT 0,
	"total_cache_read_tokens" bigint DEFAULT 0,
	"total_cost" double precision DEFAULT 0,
	"credits_charged" double precision DEFAULT 0 NOT NULL,
	"settled_input_tokens" bigint DEFAULT 0 NOT NULL,
	"settled_output_tokens" bigint DEFAULT 0 NOT NULL,
	"settled_cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"settled_cost" double precision DEFAULT 0 NOT NULL,
	"usage_settled_at" text,
	"usage_updated_at" text,
	"turn_count" integer DEFAULT 0,
	"model_id" text,
	"context_window" integer,
	"resume_from_task_id" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "agent_tasks_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "agent_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agents" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"avatar_url" text,
	"bot_config" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "agents_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "agents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "comments" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"task_id" text NOT NULL,
	"user_id" text NOT NULL,
	"agent_task_id" text,
	"text" text NOT NULL,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "comments_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "device_push_tokens" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"token" text NOT NULL,
	"platform" text NOT NULL,
	"device_id" text,
	"claim_id" text,
	"app_version" text,
	"last_seen_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"revoked_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "device_push_tokens_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "device_push_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labels" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'label' NOT NULL,
	"color" text,
	"order_num" integer,
	"rev" integer,
	"rev_by" text,
	"deleted_at" text,
	"purged_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "labels_tenant_key_name_pk" PRIMARY KEY("tenant_key","name")
);
--> statement-breakpoint
ALTER TABLE "labels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notifications" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"kind" text NOT NULL,
	"task_id" text,
	"entity_id" text,
	"actor_id" text,
	"payload" text,
	"read_at" text,
	"dismissed_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "notifications_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_agents" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"project_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "project_agents_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "project_agents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_workspaces" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"path" text NOT NULL,
	"is_default" integer DEFAULT 0 NOT NULL,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "project_workspaces_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "project_workspaces" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "projects" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"background_url" text,
	"pm_agent_id" text,
	"archived_at" text,
	"status" text DEFAULT 'active' NOT NULL,
	"support_notes" text,
	"is_sequential" integer,
	"is_focused" integer,
	"order_num" integer,
	"rev" integer,
	"rev_by" text,
	"deleted_at" text,
	"purged_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "projects_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sandboxes" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"sandbox_key" text NOT NULL,
	"project_id" text NOT NULL,
	"backup_json" text,
	"created_at" text NOT NULL,
	"last_used_at" text NOT NULL,
	CONSTRAINT "sandboxes_tenant_key_sandbox_key_pk" PRIMARY KEY("tenant_key","sandbox_key")
);
--> statement-breakpoint
ALTER TABLE "sandboxes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sections" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"project_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"order_num" integer,
	"is_collapsed" integer,
	"rev" integer,
	"rev_by" text,
	"archived_at" text,
	"purged_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "sections_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sync_meta" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "sync_meta_tenant_key_key_pk" PRIMARY KEY("tenant_key","key")
);
--> statement-breakpoint
ALTER TABLE "sync_meta" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sync_ops" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "sync_ops_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"entity" text NOT NULL,
	"sync_key" text NOT NULL,
	"payload_json" text NOT NULL,
	"recorded_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sync_ops" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "task_labels" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"task_id" text NOT NULL,
	"label_name" text NOT NULL,
	CONSTRAINT "task_labels_tenant_key_task_id_label_name_pk" PRIMARY KEY("tenant_key","task_id","label_name")
);
--> statement-breakpoint
ALTER TABLE "task_labels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "task_members" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"task_id" text NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "task_members_tenant_key_task_id_user_id_pk" PRIMARY KEY("tenant_key","task_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "task_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tasks" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'inbox' NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"description" text,
	"priority" text,
	"energy_level" text,
	"time_estimate" text,
	"is_focused_today" integer,
	"due_date" text,
	"start_date" text,
	"review_at" text,
	"completed_at" text,
	"recurrence" text,
	"trigger_spec" text,
	"attachments" text,
	"checklist" text,
	"project_id" text,
	"section_id" text,
	"parent_task_id" text,
	"assignee_id" text,
	"blocker_reason" text,
	"blocked_by" text,
	"blocks" text,
	"order_nums" text,
	"agent_last_run_id" text,
	"agent_last_touched_at" text,
	"agent_reviewed_at" text,
	"rev" integer,
	"rev_by" text,
	"archived_at" text,
	"deleted_at" text,
	"purged_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "tasks_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "usage_periods" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"period_start" text NOT NULL,
	"period_end" text NOT NULL,
	"ai_credits_used" double precision DEFAULT 0 NOT NULL,
	"ai_input_tokens" bigint DEFAULT 0 NOT NULL,
	"ai_output_tokens" bigint DEFAULT 0 NOT NULL,
	"ai_cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"ai_cost" double precision DEFAULT 0 NOT NULL,
	"ai_run_count" integer DEFAULT 0 NOT NULL,
	"workspace_bytes_snapshot" bigint DEFAULT 0 NOT NULL,
	"workspace_snapshot_at" text,
	"control_snapshot_synced_at" text,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "usage_periods_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "usage_periods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"key" text NOT NULL,
	"value" text,
	"updated_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "user_preferences_tenant_key_key_pk" PRIMARY KEY("tenant_key","key")
);
--> statement-breakpoint
ALTER TABLE "user_preferences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workspace_file_shares" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"id" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"path" text NOT NULL,
	"secret_verifier" text NOT NULL,
	"created_at" text DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "workspace_file_shares_tenant_key_id_pk" PRIMARY KEY("tenant_key","id")
);
--> statement-breakpoint
ALTER TABLE "workspace_file_shares" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_installation_owners" ADD CONSTRAINT "push_installation_owners_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_entitlements" ADD CONSTRAINT "user_entitlements_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_usage_snapshots" ADD CONSTRAINT "user_usage_snapshots_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_subscriptions_provider_subscription_idx" ON "billing_subscriptions" USING btree ("provider","provider_subscription_id");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_user_idx" ON "billing_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_provider_status_idx" ON "billing_subscriptions" USING btree ("provider","status");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_period_end_idx" ON "billing_subscriptions" USING btree ("current_period_end");--> statement-breakpoint
CREATE INDEX "push_installation_owners_user_idx" ON "push_installation_owners" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_installation_owners_active_token_idx" ON "push_installation_owners" USING btree ("current_token") WHERE "push_installation_owners"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_do_id_idx" ON "user" USING btree ("do_id");--> statement-breakpoint
CREATE INDEX "user_usage_snapshots_period_idx" ON "user_usage_snapshots" USING btree ("period_start","period_end");--> statement-breakpoint
CREATE INDEX "user_usage_snapshots_plan_idx" ON "user_usage_snapshots" USING btree ("plan");--> statement-breakpoint
CREATE UNIQUE INDEX "device_push_tokens_token_idx" ON "device_push_tokens" USING btree ("tenant_key","token");--> statement-breakpoint
CREATE INDEX "device_push_tokens_active_idx" ON "device_push_tokens" USING btree ("tenant_key","revoked_at","last_seen_at");--> statement-breakpoint
CREATE INDEX "notifications_inbox_idx" ON "notifications" USING btree ("tenant_key","dismissed_at","created_at");--> statement-breakpoint
CREATE INDEX "notifications_entity_idx" ON "notifications" USING btree ("tenant_key","kind","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_task_reminder_entity_unique_idx" ON "notifications" USING btree ("tenant_key","entity_id") WHERE "notifications"."kind" = 'task_reminder' AND "notifications"."entity_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "project_agents_project_agent_idx" ON "project_agents" USING btree ("tenant_key","project_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_ops_tenant_key_idx" ON "sync_ops" USING btree ("tenant_key","sync_key");--> statement-breakpoint
CREATE INDEX "sync_ops_tenant_seq_idx" ON "sync_ops" USING btree ("tenant_key","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_periods_period_idx" ON "usage_periods" USING btree ("tenant_key","period_start","period_end");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_file_shares_owner_path_idx" ON "workspace_file_shares" USING btree ("tenant_key","owner_user_id","path");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "agent_tasks" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "agents" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "comments" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "device_push_tokens" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "labels" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "notifications" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "project_agents" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "project_workspaces" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "projects" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sandboxes" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sections" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sync_meta" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sync_ops" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "task_labels" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "task_members" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tasks" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "usage_periods" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_preferences" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "workspace_file_shares" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));
--> statement-breakpoint
ALTER TABLE "agent_tasks" FORCE ROW LEVEL SECURITY;
ALTER TABLE "agents" FORCE ROW LEVEL SECURITY;
ALTER TABLE "comments" FORCE ROW LEVEL SECURITY;
ALTER TABLE "device_push_tokens" FORCE ROW LEVEL SECURITY;
ALTER TABLE "labels" FORCE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_agents" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_workspaces" FORCE ROW LEVEL SECURITY;
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sandboxes" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sections" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sync_meta" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sync_ops" FORCE ROW LEVEL SECURITY;
ALTER TABLE "task_labels" FORCE ROW LEVEL SECURITY;
ALTER TABLE "task_members" FORCE ROW LEVEL SECURITY;
ALTER TABLE "tasks" FORCE ROW LEVEL SECURITY;
ALTER TABLE "usage_periods" FORCE ROW LEVEL SECURITY;
ALTER TABLE "user_preferences" FORCE ROW LEVEL SECURITY;
ALTER TABLE "workspace_file_shares" FORCE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "account" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "billing_provider_events" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "billing_subscriptions" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "push_installation_owners" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "session" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "user" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_entitlements" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_usage_snapshots" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "verification" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "agent_tasks" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "agents" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "comments" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_push_tokens" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "labels" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "notifications" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_agents" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_workspaces" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "projects" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sandboxes" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sections" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sync_meta" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sync_ops" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "task_labels" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "task_members" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "tasks" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "usage_periods" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_preferences" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "workspace_file_shares" TO liaoran_app;
GRANT USAGE ON SEQUENCE sync_ops_seq_seq TO liaoran_app;
