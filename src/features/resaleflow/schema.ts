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
import type { z } from "zod";
import { organization } from "#/integrations/organizations/schema";
import type {
	ItemInput,
	ListingPackage,
	ProposalInput,
	requestInput,
} from "./contracts";

import type { StockApprovalEvidence } from "./stock-media.contracts";

const scope = () =>
	text("organization_id")
		.notNull()
		.references(() => organization.id);
const created = () =>
	timestamp("created_at", { withTimezone: true, precision: 3 })
		.notNull()
		.defaultNow();

export const intakeBatches = pgTable(
	"rf_intake_batch",
	{
		id: uuid().primaryKey(),
		organizationId: scope(),
		title: text().notNull(),
		instructions: text().notNull(),
		urls: jsonb().$type<string[]>().notNull(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [index("rf_batch_scope_idx").on(t.organizationId, t.id)],
);

export const intakeGroupingRevisions = pgTable(
	"rf_intake_grouping_revision",
	{
		id: uuid().primaryKey(),
		batchId: uuid("batch_id")
			.notNull()
			.references(() => intakeBatches.id),
		revision: integer().notNull(),
		assetIds: jsonb("asset_ids").$type<string[]>().notNull(),
		group: text("group_label").notNull(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [
		uniqueIndex("rf_intake_grouping_batch_revision_idx").on(
			t.batchId,
			t.revision,
		),
	],
);

export const intakeObjects = pgTable(
	"rf_intake_object",
	{
		id: uuid().primaryKey(),
		organizationId: scope(),
		sha256: text().notNull(),
		key: text().notNull(),
		mediaType: text("media_type").notNull(),
		bytes: integer().notNull(),
		createdAt: created(),
	},
	(t) => [
		uniqueIndex("rf_object_scope_hash_idx").on(t.organizationId, t.sha256),
	],
);

export const intakeAssets = pgTable(
	"rf_intake_asset",
	{
		id: uuid().primaryKey(),
		organizationId: scope(),
		batchId: uuid("batch_id")
			.notNull()
			.references(() => intakeBatches.id),
		objectId: uuid("object_id")
			.notNull()
			.references(() => intakeObjects.id),
		name: text().notNull(),
		group: text("group_label").notNull(),
		originalId: uuid("original_id"),
		recipe: text().notNull(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [
		index("rf_asset_batch_idx").on(t.organizationId, t.batchId, t.createdAt),
		uniqueIndex("rf_asset_batch_object_idx").on(t.batchId, t.objectId, t.group),
	],
);

export const workingItems = pgTable(
	"rf_working_item",
	{
		id: uuid().primaryKey(),
		organizationId: scope(),
		revision: integer().notNull(),
		data: jsonb().$type<ItemInput>().notNull(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [index("rf_item_scope_idx").on(t.organizationId, t.id)],
);

export const itemVersions = pgTable(
	"rf_item_revision",
	{
		itemId: uuid("item_id")
			.notNull()
			.references(() => workingItems.id),
		revision: integer().notNull(),
		data: jsonb().$type<ItemInput>().notNull(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [primaryKey({ columns: [t.itemId, t.revision] })],
);

export const workRequests = pgTable(
	"rf_work_request",
	{
		id: uuid().primaryKey(),
		organizationId: scope(),
		input: jsonb().$type<z.infer<typeof requestInput>>().notNull(),
		state: text()
			.$type<"open" | "claimed" | "submitted" | "closed">()
			.notNull(),
		revision: integer().notNull(),
		leaseId: uuid("lease_id"),
		leaseActor: text("lease_actor"),
		leaseUntil: timestamp("lease_until", { withTimezone: true, precision: 3 }),
		checkpoint: text(),
		result: text(),
		note: text(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [index("rf_request_scope_idx").on(t.organizationId, t.id)],
);

export const requestEvents = pgTable(
	"rf_request_event",
	{
		requestId: uuid("request_id")
			.notNull()
			.references(() => workRequests.id),
		revision: integer().notNull(),
		action: text().notNull(),
		content: text(),
		actor: text().notNull(),
		createdAt: created(),
	},
	(t) => [primaryKey({ columns: [t.requestId, t.revision] })],
);

export const proposals = pgTable(
	"rf_proposal",
	{
		id: uuid().primaryKey(),
		organizationId: scope(),
		itemId: uuid("item_id")
			.notNull()
			.references(() => workingItems.id),
		revision: integer().notNull(),
		data: jsonb().$type<ProposalInput>().notNull(),
		state: text().$type<"draft" | "approved" | "rejected">().notNull(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [index("rf_proposal_scope_idx").on(t.organizationId, t.id)],
);

export const proposalVersions = pgTable(
	"rf_proposal_revision",
	{
		proposalId: uuid("proposal_id")
			.notNull()
			.references(() => proposals.id),
		revision: integer().notNull(),
		data: jsonb().$type<ProposalInput>().notNull(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [primaryKey({ columns: [t.proposalId, t.revision] })],
);

export const proposalReviews = pgTable(
	"rf_proposal_review",
	{
		proposalId: uuid("proposal_id")
			.notNull()
			.references(() => proposals.id),
		revision: integer().notNull(),
		decision: text().$type<"approve" | "reject">().notNull(),
		note: text().notNull(),
		snapshot: jsonb().$type<ListingPackage>(),
		stockEvidence: jsonb("stock_evidence").$type<StockApprovalEvidence[]>(),
		createdAt: created(),
		createdBy: text().notNull(),
	},
	(t) => [primaryKey({ columns: [t.proposalId, t.revision] })],
);
