import {
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { organization } from "#/integrations/organizations/schema";
import { intakeAssets } from "./schema";
import type { StockRights } from "./stock-media.contracts";

export const stockMedia = pgTable(
	"rf_stock_media",
	{
		id: uuid().primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id),
		assetId: uuid("asset_id")
			.notNull()
			.references(() => intakeAssets.id),
		sourceHash: text("source_hash").notNull(),
		sourceUrl: text("source_url").notNull(),
		productIdentifier: text("product_identifier").notNull(),
		identifierKey: text("identifier_key").notNull(),
		variantEvidence: text("variant_evidence").notNull(),
		revision: integer().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
			.notNull()
			.defaultNow(),
		createdBy: text("created_by").notNull(),
	},
	(table) => [
		uniqueIndex("rf_stock_media_scope_hash_idx").on(
			table.organizationId,
			table.sourceHash,
		),
		index("rf_stock_media_scope_identifier_idx").on(
			table.organizationId,
			table.identifierKey,
			table.id,
		),
		index("rf_stock_media_scope_created_idx").on(
			table.organizationId,
			table.createdAt,
			table.id,
		),
	],
);

export const stockMediaRevisions = pgTable(
	"rf_stock_media_revision",
	{
		mediaId: uuid("media_id")
			.notNull()
			.references(() => stockMedia.id),
		revision: integer().notNull(),
		rights: jsonb().$type<StockRights>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
			.notNull()
			.defaultNow(),
		createdBy: text("created_by").notNull(),
	},
	(table) => [primaryKey({ columns: [table.mediaId, table.revision] })],
);
