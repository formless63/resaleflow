CREATE TABLE "rf_listing_delivery" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"destination" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"expected_remote_revision" text,
	"status" text NOT NULL,
	"attempts" integer NOT NULL,
	"attempt_id" uuid NOT NULL,
	"lease_until" timestamp (3) with time zone NOT NULL,
	"retry_after" timestamp (3) with time zone,
	"package_hash" text,
	"outcome" jsonb,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rf_listing_delivery" ADD CONSTRAINT "rf_listing_delivery_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_listing_delivery" ADD CONSTRAINT "rf_listing_delivery_proposal_id_rf_proposal_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."rf_proposal"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rf_delivery_proposal_idx" ON "rf_listing_delivery" USING btree ("organization_id","proposal_id","revision");