import {
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { organization } from "#/integrations/organizations/schema";
import type { LoxepDeliveryResult, LoxepReceipt } from "./loxep.server";
import { proposals } from "./schema";

export interface ReceiptPollState {
	version: number;
	receipt?: LoxepReceipt;
	checkedAt?: string;
	retryAfter?: string;
	error?: Extract<LoxepDeliveryResult, { outcome: "failed" }>["code"];
}

export const listingDeliveries = pgTable(
	"rf_listing_delivery",
	{
		id: text().primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id),
		proposalId: uuid("proposal_id")
			.notNull()
			.references(() => proposals.id),
		revision: integer().notNull(),
		destination: text().notNull(),
		connectionId: uuid("connection_id").notNull(),
		expectedRemoteRevision: text("expected_remote_revision"),
		status: text().$type<"sending" | "accepted" | "failed">().notNull(),
		attempts: integer().notNull(),
		attemptId: uuid("attempt_id").notNull(),
		leaseUntil: timestamp("lease_until", {
			withTimezone: true,
			precision: 3,
		}).notNull(),
		retryAfter: timestamp("retry_after", { withTimezone: true, precision: 3 }),
		packageHash: text("package_hash"),
		outcome: jsonb().$type<LoxepDeliveryResult>(),
		receiptPoll: jsonb("receipt_poll").$type<ReceiptPollState>(),
		updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("rf_delivery_proposal_idx").on(
			table.organizationId,
			table.proposalId,
			table.revision,
		),
	],
);
