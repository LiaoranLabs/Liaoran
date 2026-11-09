CREATE TABLE "auth_rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"window_start" timestamp with time zone NOT NULL
);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "auth_rate_limits" TO liaoran_app;
