CREATE TABLE "rf_intake_grouping_revision" (
	"id" uuid PRIMARY KEY NOT NULL,
	"batch_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"asset_ids" jsonb NOT NULL,
	"group_label" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rf_intake_grouping_revision" ADD CONSTRAINT "rf_intake_grouping_revision_batch_id_rf_intake_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."rf_intake_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rf_intake_grouping_batch_revision_idx" ON "rf_intake_grouping_revision" USING btree ("batch_id","revision");