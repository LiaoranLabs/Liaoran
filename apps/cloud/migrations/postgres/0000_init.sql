-- tenant_key is the application user.id; user.do_id is routing metadata only.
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
CREATE TABLE "push_installations" (
	"id" text NOT NULL,
	"device_id" text PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"token" text NOT NULL,
	"platform" text NOT NULL,
	"app_version" text,
	"last_seen_at" timestamp with time zone NOT NULL,
	"claim_id" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "push_installations_id_unique" UNIQUE("id")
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
CREATE TABLE "sync_batch_receipts" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"client_id" text NOT NULL,
	"batch_id" text NOT NULL,
	"operation_ids" text[] NOT NULL,
	"request_hash" text NOT NULL,
	"generation" text NOT NULL,
	"ack_position" bigint NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_batch_receipts_tenant_key_client_id_batch_id_pk" PRIMARY KEY("tenant_key","client_id","batch_id"),
	CONSTRAINT "sync_batch_receipts_position_check" CHECK ("sync_batch_receipts"."ack_position" >= 0),
	CONSTRAINT "sync_batch_receipts_operations_check" CHECK (cardinality("sync_batch_receipts"."operation_ids") > 0)
);
--> statement-breakpoint
ALTER TABLE "sync_batch_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sync_entity_changes" (
	"tenant_key" text DEFAULT current_setting('app.tenant_key') NOT NULL,
	"position" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "sync_entity_changes_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"entity" text NOT NULL,
	"record_id" text NOT NULL,
	"change_kind" text NOT NULL,
	"document" jsonb NOT NULL,
	"source_client_id" text,
	"mutation_id" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_entity_changes_kind_check" CHECK ("sync_entity_changes"."change_kind" IN ('insert', 'update', 'delete')),
	CONSTRAINT "sync_entity_changes_origin_check" CHECK (("sync_entity_changes"."source_client_id" IS NULL) = ("sync_entity_changes"."mutation_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "sync_entity_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sync_tenant_state" (
	"tenant_key" text PRIMARY KEY DEFAULT current_setting('app.tenant_key') NOT NULL,
	"protocol_version" integer NOT NULL,
	"generation" text NOT NULL,
	"head_position" bigint DEFAULT 0 NOT NULL,
	"retained_after" bigint DEFAULT 0 NOT NULL,
	"last_pruned_at" timestamp with time zone,
	"agent_cursors" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "sync_tenant_state_positions_check" CHECK ("sync_tenant_state"."head_position" >= "sync_tenant_state"."retained_after" AND "sync_tenant_state"."retained_after" >= 0),
	CONSTRAINT "sync_tenant_state_agent_cursors_check" CHECK (jsonb_typeof("sync_tenant_state"."agent_cursors") = 'object')
);
--> statement-breakpoint
ALTER TABLE "sync_tenant_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
ALTER TABLE "push_installations" ADD CONSTRAINT "push_installations_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_entitlements" ADD CONSTRAINT "user_entitlements_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_subscriptions_provider_subscription_idx" ON "billing_subscriptions" USING btree ("provider","provider_subscription_id");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_user_idx" ON "billing_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_provider_status_idx" ON "billing_subscriptions" USING btree ("provider","status");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_period_end_idx" ON "billing_subscriptions" USING btree ("current_period_end");--> statement-breakpoint
CREATE INDEX "push_installations_user_idx" ON "push_installations" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_installations_active_token_idx" ON "push_installations" USING btree ("token") WHERE "push_installations"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_do_id_idx" ON "user" USING btree ("do_id");--> statement-breakpoint
CREATE INDEX "notifications_inbox_idx" ON "notifications" USING btree ("tenant_key","dismissed_at","created_at");--> statement-breakpoint
CREATE INDEX "notifications_entity_idx" ON "notifications" USING btree ("tenant_key","kind","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_task_reminder_entity_unique_idx" ON "notifications" USING btree ("tenant_key","entity_id") WHERE "notifications"."kind" = 'task_reminder' AND "notifications"."entity_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "project_agents_project_agent_idx" ON "project_agents" USING btree ("tenant_key","project_id","agent_id");--> statement-breakpoint
CREATE INDEX "sync_batch_receipts_operations_idx" ON "sync_batch_receipts" USING gin ("operation_ids");--> statement-breakpoint
CREATE INDEX "sync_entity_changes_record_idx" ON "sync_entity_changes" USING btree ("tenant_key","entity","record_id","position");--> statement-breakpoint
CREATE INDEX "sync_entity_changes_position_idx" ON "sync_entity_changes" USING btree ("tenant_key","position");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_entity_changes_origin_unique" ON "sync_entity_changes" USING btree ("tenant_key","source_client_id","mutation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_periods_period_idx" ON "usage_periods" USING btree ("tenant_key","period_start","period_end");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_file_shares_owner_path_idx" ON "workspace_file_shares" USING btree ("tenant_key","owner_user_id","path");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "agent_tasks" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "agents" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "comments" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "labels" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "notifications" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "project_agents" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "project_workspaces" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "projects" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sandboxes" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sections" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sync_batch_receipts" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sync_entity_changes" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sync_tenant_state" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "task_labels" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "task_members" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tasks" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "usage_periods" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "backoffice_usage_read" ON "usage_periods" AS PERMISSIVE FOR SELECT TO "liaoran_app" USING ((select current_setting('app.backoffice_usage_read', true)) = 'on');--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_preferences" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "workspace_file_shares" AS PERMISSIVE FOR ALL TO "liaoran_app" USING (tenant_key = (select current_setting('app.tenant_key', true))) WITH CHECK (tenant_key = (select current_setting('app.tenant_key', true)));
--> statement-breakpoint
ALTER TABLE "agent_tasks" FORCE ROW LEVEL SECURITY;
ALTER TABLE "agents" FORCE ROW LEVEL SECURITY;
ALTER TABLE "comments" FORCE ROW LEVEL SECURITY;
ALTER TABLE "labels" FORCE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_agents" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_workspaces" FORCE ROW LEVEL SECURITY;
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sandboxes" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sections" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sync_batch_receipts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sync_entity_changes" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sync_tenant_state" FORCE ROW LEVEL SECURITY;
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
GRANT SELECT, INSERT, UPDATE, DELETE ON "push_installations" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "session" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "user" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_entitlements" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "verification" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "agent_tasks" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "agents" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "comments" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "labels" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "notifications" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_agents" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_workspaces" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "projects" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sandboxes" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sections" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sync_batch_receipts" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sync_entity_changes" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "sync_tenant_state" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "task_labels" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "task_members" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "tasks" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "usage_periods" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_preferences" TO liaoran_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "workspace_file_shares" TO liaoran_app;
GRANT USAGE ON SEQUENCE sync_entity_changes_position_seq TO liaoran_app;
