import type {
	ResearchPacket,
	ResearchResult,
	ResultPreview,
} from "@formless63/market-research";
import {
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { organization } from "#/integrations/organizations/schema";
import type { reviewInvoice } from "./invoice";
import { intakeAssets, itemVersions, workingItems } from "./schema";

const organizationScope = () =>
	text("organization_id")
		.notNull()
		.references(() => organization.id);

const createdTime = () =>
	timestamp("created_at", { withTimezone: true, precision: 3 })
		.notNull()
		.defaultNow();

export const researchPackets = pgTable(
	"rf_research_packet",
	{
		id: uuid().primaryKey(),
		organizationId: organizationScope(),
		itemId: uuid("item_id")
			.notNull()
			.references(() => workingItems.id),
		itemRevision: integer("item_revision").notNull(),
		instructions: text().notNull(),
		packet: jsonb().$type<ResearchPacket>().notNull(),
		createdBy: text("created_by").notNull(),
		createdAt: createdTime(),
	},
	(table) => [
		uniqueIndex("rf_research_packet_scope_id_uidx").on(
			table.organizationId,
			table.id,
		),
		index("rf_research_packet_item_idx").on(
			table.organizationId,
			table.itemId,
			table.id,
		),
		foreignKey({
			name: "rf_research_packet_item_revision_fk",
			columns: [table.itemId, table.itemRevision],
			foreignColumns: [itemVersions.itemId, itemVersions.revision],
		}),
	],
);

export const researchSubmissions = pgTable(
	"rf_research_submission",
	{
		id: uuid().primaryKey(),
		organizationId: organizationScope(),
		packetId: uuid("packet_id").notNull(),
		resultId: text("result_id").notNull(),
		resultHash: text("result_hash").notNull(),
		submittedJson: text("submitted_json").notNull(),
		result: jsonb().$type<ResearchResult>().notNull(),
		diagnostics: jsonb().$type<ResultPreview["diagnostics"]>().notNull(),
		status: text()
			.$type<Exclude<ResultPreview["status"], "rejected">>()
			.notNull(),
		createdBy: text("created_by").notNull(),
		createdAt: createdTime(),
	},
	(table) => [
		uniqueIndex("rf_research_submission_result_uidx").on(
			table.organizationId,
			table.packetId,
			table.resultId,
		),
		index("rf_research_submission_packet_idx").on(
			table.organizationId,
			table.packetId,
			table.id,
		),
		foreignKey({
			name: "rf_research_submission_packet_fk",
			columns: [table.organizationId, table.packetId],
			foreignColumns: [researchPackets.organizationId, researchPackets.id],
		}),
	],
);

export const invoiceReviews = pgTable(
	"rf_invoice_review",
	{
		id: uuid().primaryKey(),
		organizationId: organizationScope(),
		assetId: uuid("asset_id")
			.notNull()
			.references(() => intakeAssets.id),
		inputHash: text("input_hash").notNull(),
		review: jsonb().$type<ReturnType<typeof reviewInvoice>>().notNull(),
		createdBy: text("created_by").notNull(),
		createdAt: createdTime(),
	},
	(table) => [
		uniqueIndex("rf_invoice_review_input_uidx").on(
			table.organizationId,
			table.assetId,
			table.inputHash,
		),
		index("rf_invoice_review_scope_idx").on(table.organizationId, table.id),
	],
);
