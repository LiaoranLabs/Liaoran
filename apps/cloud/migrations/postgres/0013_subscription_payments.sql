CREATE TABLE "billing_subscription_payments" (
	"provider" text NOT NULL,
	"provider_transaction_id" text NOT NULL,
	"user_id" text NOT NULL,
	"provider_product_id" text,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"amount" numeric(20, 6),
	"currency" text,
	"environment" text NOT NULL,
	"store" text,
	"refunded_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_subscription_payments_provider_provider_transaction_id_pk" PRIMARY KEY("provider","provider_transaction_id")
);
--> statement-breakpoint
ALTER TABLE "billing_subscription_payments" ADD CONSTRAINT "billing_subscription_payments_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_subscription_payments_user_idx" ON "billing_subscription_payments" USING btree ("user_id","period_start");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "billing_subscription_payments" TO liaoran_app;