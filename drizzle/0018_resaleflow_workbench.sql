CREATE TABLE "rf_intake_asset" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"batch_id" uuid NOT NULL,
	"object_id" uuid NOT NULL,
	"name" text NOT NULL,
	"group_label" text NOT NULL,
	"original_id" uuid,
	"recipe" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_intake_batch" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"title" text NOT NULL,
	"instructions" text NOT NULL,
	"urls" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_intake_object" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"sha256" text NOT NULL,
	"key" text NOT NULL,
	"media_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_item_revision" (
	"item_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL,
	CONSTRAINT "rf_item_revision_item_id_revision_pk" PRIMARY KEY("item_id","revision")
);
--> statement-breakpoint
CREATE TABLE "rf_proposal_review" (
	"proposal_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"decision" text NOT NULL,
	"note" text NOT NULL,
	"snapshot" jsonb,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL,
	CONSTRAINT "rf_proposal_review_proposal_id_revision_pk" PRIMARY KEY("proposal_id","revision")
);
--> statement-breakpoint
CREATE TABLE "rf_proposal_revision" (
	"proposal_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL,
	CONSTRAINT "rf_proposal_revision_proposal_id_revision_pk" PRIMARY KEY("proposal_id","revision")
);
--> statement-breakpoint
CREATE TABLE "rf_proposal" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"item_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"data" jsonb NOT NULL,
	"state" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_request_event" (
	"request_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"action" text NOT NULL,
	"content" text,
	"actor" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rf_request_event_request_id_revision_pk" PRIMARY KEY("request_id","revision")
);
--> statement-breakpoint
CREATE TABLE "rf_work_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"input" jsonb NOT NULL,
	"state" text NOT NULL,
	"revision" integer NOT NULL,
	"lease_id" uuid,
	"lease_actor" text,
	"lease_until" timestamp (3) with time zone,
	"checkpoint" text,
	"result" text,
	"note" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_working_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"revision" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"createdBy" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rf_intake_asset" ADD CONSTRAINT "rf_intake_asset_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_intake_asset" ADD CONSTRAINT "rf_intake_asset_batch_id_rf_intake_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."rf_intake_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_intake_asset" ADD CONSTRAINT "rf_intake_asset_object_id_rf_intake_object_id_fk" FOREIGN KEY ("object_id") REFERENCES "public"."rf_intake_object"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_intake_batch" ADD CONSTRAINT "rf_intake_batch_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_intake_object" ADD CONSTRAINT "rf_intake_object_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_item_revision" ADD CONSTRAINT "rf_item_revision_item_id_rf_working_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."rf_working_item"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_proposal_review" ADD CONSTRAINT "rf_proposal_review_proposal_id_rf_proposal_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."rf_proposal"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_proposal_revision" ADD CONSTRAINT "rf_proposal_revision_proposal_id_rf_proposal_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."rf_proposal"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_proposal" ADD CONSTRAINT "rf_proposal_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_proposal" ADD CONSTRAINT "rf_proposal_item_id_rf_working_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."rf_working_item"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_request_event" ADD CONSTRAINT "rf_request_event_request_id_rf_work_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."rf_work_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_work_request" ADD CONSTRAINT "rf_work_request_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_working_item" ADD CONSTRAINT "rf_working_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rf_asset_batch_idx" ON "rf_intake_asset" USING btree ("organization_id","batch_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rf_asset_batch_object_idx" ON "rf_intake_asset" USING btree ("batch_id","object_id","group_label");--> statement-breakpoint
CREATE INDEX "rf_batch_scope_idx" ON "rf_intake_batch" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "rf_object_scope_hash_idx" ON "rf_intake_object" USING btree ("organization_id","sha256");--> statement-breakpoint
CREATE INDEX "rf_proposal_scope_idx" ON "rf_proposal" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "rf_request_scope_idx" ON "rf_work_request" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "rf_item_scope_idx" ON "rf_working_item" USING btree ("organization_id","id");