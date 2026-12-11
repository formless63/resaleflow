import "@tanstack/react-start/server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { getAsset } from "./assets.server";
import { type ListingPackage, listingPackageSchema } from "./contracts";
import type { deliveryInput, deliverySendInput } from "./delivery-commands";
import { listingDeliveries, type ReceiptPollState } from "./delivery-schema";
import {
	deliverLoxepPackage,
	type LoxepConnection,
	type LoxepDeliveryResult,
	loxepIdempotencyKey,
	loxepReceiverUrl,
	pollLoxepReceipt,
} from "./loxep.server";
import { createListingZip } from "./packages";
import { proposalReviews, proposals } from "./schema";
import {
	type Actor,
	audit,
	conflict,
	notFound,
	scoped,
	type Transaction,
	WorkbenchError,
} from "./workbench.server";

const connectionSchema = z.object({
	origin: z.url({ protocol: /^https$/ }),
	connectionId: z.uuid(),
	token: z.string().min(16).max(4096),
});
function configured(organizationId: string): LoxepConnection | undefined {
	if (process.env.RESALEFLOW_LOXEP_ORG !== organizationId) return;
	const parsed = connectionSchema.safeParse({
		origin: process.env.RESALEFLOW_LOXEP_ORIGIN,
		connectionId: process.env.RESALEFLOW_LOXEP_CONNECTION_ID,
		token: process.env.RESALEFLOW_LOXEP_TOKEN,
	});
	if (!parsed.success) return;
	const endpoint = loxepReceiverUrl(parsed.data);
	return endpoint ? { ...parsed.data, origin: endpoint.origin } : undefined;
}

type DeliveryInput = z.infer<typeof deliveryInput>;
type DeliverySend = z.infer<typeof deliverySendInput>;
async function approved(
	tx: Transaction,
	input: DeliveryInput,
	lock = false,
): Promise<ListingPackage> {
	const query = tx
		.select({ snapshot: proposalReviews.snapshot })
		.from(proposalReviews)
		.innerJoin(proposals, eq(proposals.id, proposalReviews.proposalId))
		.where(
			and(
				eq(proposals.organizationId, input.organizationId),
				eq(proposalReviews.proposalId, input.proposalId),
				eq(proposalReviews.revision, input.revision),
				eq(proposalReviews.decision, "approve"),
			),
		);
	const [row] = await (lock
		? query.for("update", { of: proposalReviews })
		: query);
	if (!row?.snapshot) notFound();
	return listingPackageSchema.parse(row.snapshot);
}

function deliveryView(row: typeof listingDeliveries.$inferSelect) {
	const {
		attemptId: _attemptId,
		leaseUntil: _leaseUntil,
		receiptPoll,
		...safe
	} = row;
	const { version: _version, ...poll } = receiptPoll ?? { version: 0 };
	return { ...safe, receiptPoll: receiptPoll ? poll : null };
}
function receiptScope(input: DeliveryInput, connection: LoxepConnection) {
	return and(
		eq(listingDeliveries.organizationId, input.organizationId),
		eq(listingDeliveries.proposalId, input.proposalId),
		eq(listingDeliveries.connectionId, connection.connectionId),
		eq(listingDeliveries.destination, connection.origin),
		eq(listingDeliveries.status, "accepted"),
	);
}

async function latestReceipt(
	tx: Transaction,
	input: DeliveryInput,
	connection: LoxepConnection,
	includeCurrent: boolean,
) {
	const compare = includeCurrent ? lte : lt;
	const [row] = await tx
		.select()
		.from(listingDeliveries)
		.where(
			and(
				receiptScope(input, connection),
				compare(listingDeliveries.revision, input.revision),
			),
		)
		.orderBy(desc(listingDeliveries.revision))
		.limit(1);
	return row;
}

export function previewDelivery(
	actor: Actor,
	input: DeliveryInput,
	connection = configured(input.organizationId),
) {
	return scoped(actor, input.organizationId, false, async (tx, role) => {
		const snapshot = await approved(tx, input);
		const rows = await tx
			.select()
			.from(listingDeliveries)
			.where(
				and(
					eq(listingDeliveries.organizationId, input.organizationId),
					eq(listingDeliveries.proposalId, input.proposalId),
					eq(listingDeliveries.revision, input.revision),
				),
			)
			.limit(25);
		const previous =
			connection && (await latestReceipt(tx, input, connection, false));
		return {
			destination: connection?.origin ?? null,
			currentDeliveryId: connection
				? loxepIdempotencyKey(
						connection.connectionId,
						input.proposalId,
						input.revision,
					)
				: null,
			previousDelivery: previous ? deliveryView(previous) : null,
			canSend: Boolean(connection && role !== "member" && !actor.keyId),
			files: snapshot.assets.length,
			bytes: snapshot.assets.reduce((total, file) => total + file.bytes, 0),
			deliveries: rows.map(deliveryView),
		};
	});
}

type Dependencies = {
	connection?: LoxepConnection;
	send?: typeof deliverLoxepPackage;
};
export async function sendApprovedPackage(
	actor: Actor,
	input: DeliverySend,
	dependencies: Dependencies = {},
) {
	if (actor.keyId)
		throw new WorkbenchError("forbidden", "Delivery requires a human session.");
	const connection =
		dependencies.connection ?? configured(input.organizationId);
	if (!connection)
		throw new WorkbenchError(
			"validation_error",
			"Loxep is not configured for this organization.",
		);
	const id = loxepIdempotencyKey(
		connection.connectionId,
		input.proposalId,
		input.revision,
	);
	const destination = new URL(connection.origin).origin;
	const predicate = and(
		eq(listingDeliveries.id, id),
		eq(listingDeliveries.organizationId, input.organizationId),
	);
	const attemptId = randomUUID();

	const claim = await scoped(actor, input.organizationId, true, async (tx) => {
		const snapshot = await approved(tx, input, true);
		const [existing] = await tx
			.select()
			.from(listingDeliveries)
			.where(predicate)
			.for("update");
		if (
			existing?.destination !== undefined &&
			(existing.destination !== destination ||
				existing.expectedRemoteRevision !==
					(input.expectedRemoteRevision ?? null))
		) {
			conflict(
				"This package delivery already has a different receiver or revision precondition.",
			);
		}
		if (existing?.status === "accepted")
			return { done: deliveryView(existing) } as const;
		if (
			existing?.status === "failed" &&
			existing.outcome?.outcome === "failed" &&
			!existing.outcome.retryable
		) {
			return { done: deliveryView(existing) } as const;
		}
		const [clock] = await tx
			.select({
				now: sql<Date>`clock_timestamp()`.mapWith(proposalReviews.createdAt),
			})
			.from(proposalReviews)
			.where(
				and(
					eq(proposalReviews.proposalId, input.proposalId),
					eq(proposalReviews.revision, input.revision),
				),
			);
		if (
			(existing?.status === "sending" && existing.leaseUntil > clock.now) ||
			(existing?.retryAfter && existing.retryAfter > clock.now)
		)
			conflict("This sending attempt is active or waiting to retry.");
		const values = {
			status: "sending" as const,
			attemptId,
			attempts: (existing?.attempts ?? 0) + 1,
			leaseUntil: new Date(clock.now.getTime() + 180_000),
			retryAfter: null,
			updatedAt: clock.now,
		};
		if (existing)
			await tx.update(listingDeliveries).set(values).where(predicate);
		else
			await tx.insert(listingDeliveries).values({
				...values,
				id,
				organizationId: input.organizationId,
				proposalId: input.proposalId,
				revision: input.revision,
				destination,
				connectionId: connection.connectionId,
				expectedRemoteRevision: input.expectedRemoteRevision,
			});
		await audit(
			tx,
			actor,
			"deliveries.claim",
			input.proposalId,
			input.revision,
		);
		return { snapshot } as const;
	});
	if ("done" in claim) return claim.done;
	const deadline = AbortSignal.timeout(100_000);
	let outcome: LoxepDeliveryResult;
	const attempt = and(predicate, eq(listingDeliveries.attemptId, attemptId));
	try {
		const bytes = await createListingZip(claim.snapshot, async (asset) => {
			deadline.throwIfAborted();
			const response = await getAsset(
				actor,
				input.organizationId,
				asset.assetId,
				true,
				deadline,
			);
			return new Uint8Array(await response.arrayBuffer());
		});
		const sha256 = createHash("sha256").update(bytes).digest("hex");
		await scoped(actor, input.organizationId, true, async (tx) => {
			const [existing] = await tx
				.select()
				.from(listingDeliveries)
				.where(attempt)
				.for("update");
			if (
				!existing ||
				(existing.packageHash && existing.packageHash !== sha256)
			)
				conflict("The archived bytes differ from the first attempt.");
			await tx
				.update(listingDeliveries)
				.set({ packageHash: sha256 })
				.where(attempt);
		});
		outcome = await (dependencies.send ?? deliverLoxepPackage)(
			connection,
			{
				bytes,
				sha256,
				proposalId: input.proposalId,
				revision: input.revision,
				expectedRemoteRevision: input.expectedRemoteRevision,
			},
			deadline,
		);
	} catch (error) {
		outcome =
			error instanceof WorkbenchError && error.code === "conflict"
				? { outcome: "failed", code: "invalid_package", retryable: false }
				: { outcome: "failed", code: "transport_error", retryable: true };
	}
	return scoped(actor, input.organizationId, true, async (tx) => {
		const now = new Date();
		const [row] = await tx
			.update(listingDeliveries)
			.set({
				status: outcome.outcome,
				outcome,
				updatedAt: now,
				retryAfter:
					outcome.outcome === "failed" && outcome.retryAfterMs
						? new Date(now.getTime() + outcome.retryAfterMs)
						: null,
			})
			.where(attempt)
			.returning();
		if (!row) conflict("The delivery attempt is no longer current.");
		await audit(
			tx,
			actor,
			`deliveries.${outcome.outcome}`,
			input.proposalId,
			input.revision,
		);
		return deliveryView(row);
	});
}

type PollDependencies = {
	connection?: LoxepConnection;
	poll?: typeof pollLoxepReceipt;
};

export async function refreshDeliveryReceipt(
	actor: Actor,
	input: DeliveryInput,
	dependencies: PollDependencies = {},
) {
	if (actor.keyId)
		throw new WorkbenchError(
			"forbidden",
			"Receipt refresh requires a human session.",
		);
	const connection =
		dependencies.connection ?? configured(input.organizationId);
	if (!connection)
		throw new WorkbenchError(
			"validation_error",
			"Loxep is not configured for this organization.",
		);

	const target = await scoped(actor, input.organizationId, true, async (tx) => {
		await approved(tx, input);
		const row = await latestReceipt(tx, input, connection, true);
		if (
			row?.outcome?.outcome !== "accepted" ||
			row.outcome.receipt.idempotencyKey !== row.id ||
			row.outcome.receipt.proposalId !== row.proposalId ||
			row.outcome.receipt.revision !== row.revision ||
			row.outcome.receipt.sha256 !== row.packageHash
		)
			notFound();
		if (
			row.receiptPoll?.retryAfter &&
			Date.parse(row.receiptPoll.retryAfter) > Date.now()
		)
			conflict("Loxep requested a delay before checking this receipt again.");
		return { row, receipt: row.outcome.receipt };
	});
	const result = await (dependencies.poll ?? pollLoxepReceipt)(
		connection,
		target.receipt,
	);
	return scoped(actor, input.organizationId, true, async (tx) => {
		const predicate = and(
			receiptScope(input, connection),
			eq(listingDeliveries.id, target.row.id),
		);
		const [current] = await tx
			.select()
			.from(listingDeliveries)
			.where(predicate)
			.for("update");
		if (!current) notFound();
		const previous = current.receiptPoll;
		if (previous?.version !== target.row.receiptPoll?.version)
			return deliveryView(current);

		const known = previous?.receipt ?? target.receipt;
		const state: ReceiptPollState = {
			...previous,
			version: (previous?.version ?? 0) + 1,
		};
		delete state.retryAfter;
		if (result.outcome === "failed") {
			state.error = result.code;
			if (result.retryAfterMs !== undefined)
				state.retryAfter = new Date(
					Date.now() + result.retryAfterMs,
				).toISOString();
		} else if (
			(known.remoteDraftId &&
				known.remoteDraftId !== result.receipt.remoteDraftId) ||
			(known.status !== "received" && result.receipt.status === "received") ||
			(["draft_imported", "rejected"].includes(known.status) &&
				known.status !== result.receipt.status)
		) {
			state.error = "invalid_receipt";
		} else {
			state.receipt = result.receipt;
			state.checkedAt = new Date().toISOString();
			delete state.error;
		}
		const [updated] = await tx
			.update(listingDeliveries)
			.set({ receiptPoll: state })
			.where(predicate)
			.returning();
		return deliveryView(updated);
	});
}
