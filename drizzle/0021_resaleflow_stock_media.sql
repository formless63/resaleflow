CREATE TABLE "rf_stock_media" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"source_hash" text NOT NULL,
	"source_url" text NOT NULL,
	"product_identifier" text NOT NULL,
	"identifier_key" text NOT NULL,
	"variant_evidence" text NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rf_stock_media_revision" (
	"media_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"rights" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "rf_stock_media_revision_media_id_revision_pk" PRIMARY KEY("media_id","revision")
);
--> statement-breakpoint
ALTER TABLE "rf_proposal_review" ADD COLUMN "stock_evidence" jsonb;--> statement-breakpoint
ALTER TABLE "rf_stock_media" ADD CONSTRAINT "rf_stock_media_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_stock_media" ADD CONSTRAINT "rf_stock_media_asset_id_rf_intake_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."rf_intake_asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rf_stock_media_revision" ADD CONSTRAINT "rf_stock_media_revision_media_id_rf_stock_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."rf_stock_media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rf_stock_media_scope_hash_idx" ON "rf_stock_media" USING btree ("organization_id","source_hash");--> statement-breakpoint
CREATE INDEX "rf_stock_media_scope_identifier_idx" ON "rf_stock_media" USING btree ("organization_id","identifier_key","id");--> statement-breakpoint
CREATE INDEX "rf_stock_media_scope_created_idx" ON "rf_stock_media" USING btree ("organization_id","created_at","id");