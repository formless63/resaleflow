CREATE TABLE "rf_invoice_review" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"input_hash" text NOT NULL,
	"review" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_research_packet" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"item_id" uuid NOT NULL,
	"item_revision" integer NOT NULL,
	"instructions" text NOT NULL,
	"packet" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_research_submission" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"packet_id" uuid NOT NULL,
	"result_id" text NOT NULL,
	"result_hash" text NOT NULL,
	"submitted_json" text NOT NULL,
	"result" jsonb NOT NULL,
	"diagnostics" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rf_invoice_review" ADD CONSTRAINT "rf_invoice_review_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_invoice_review" ADD CONSTRAINT "rf_invoice_review_asset_id_rf_intake_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."rf_intake_asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_research_packet" ADD CONSTRAINT "rf_research_packet_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_research_packet" ADD CONSTRAINT "rf_research_packet_item_id_rf_working_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."rf_working_item"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_research_packet" ADD CONSTRAINT "rf_research_packet_item_revision_fk" FOREIGN KEY ("item_id","item_revision") REFERENCES "public"."rf_item_revision"("item_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_research_submission" ADD CONSTRAINT "rf_research_submission_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rf_research_packet_scope_id_uidx" ON "rf_research_packet" USING btree ("organization_id","id");--> statement-breakpoint
ALTER TABLE "rf_research_submission" ADD CONSTRAINT "rf_research_submission_packet_fk" FOREIGN KEY ("organization_id","packet_id") REFERENCES "public"."rf_research_packet"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rf_invoice_review_input_uidx" ON "rf_invoice_review" USING btree ("organization_id","asset_id","input_hash");--> statement-breakpoint
CREATE INDEX "rf_invoice_review_scope_idx" ON "rf_invoice_review" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "rf_research_packet_item_idx" ON "rf_research_packet" USING btree ("organization_id","item_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "rf_research_submission_result_uidx" ON "rf_research_submission" USING btree ("organization_id","packet_id","result_id");--> statement-breakpoint
CREATE INDEX "rf_research_submission_packet_idx" ON "rf_research_submission" USING btree ("organization_id","packet_id","id");