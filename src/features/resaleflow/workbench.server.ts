import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "#/db";
import { appendAuditEvent } from "#/integrations/audit-log/audit.server";
import {
	listOwnOrganizations,
	resolveTenantContext,
	setOrganizationTransactionBounds,
} from "#/integrations/organizations/organizations.server";
import { OrganizationError } from "#/integrations/organizations/validation";
import {
	type ItemInput,
	listingPackageSchema,
	maxPackageAssetBytes,
	maxPackageAssets,
	maxPackageManifestBytes,
	type ProposalInput,
	type ReadCommand,
	type WriteCommand,
} from "./contracts";
import { invoiceReviews } from "./evidence-schema";
import {
	intakeAssets,
	intakeBatches,
	intakeGroupingRevisions,
	intakeObjects,
	itemVersions,
	proposalReviews,
	proposals,
	proposalVersions,
	requestEvents,
	workingItems,
	workRequests,
} from "./schema";

import type { StockApprovalEvidence } from "./stock-media.contracts";
import { lockStockMedia, stockApprovalAssessment } from "./stock-media.server";

export type Actor = { userId: string; keyId?: string };
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class WorkbenchError extends Error {
	constructor(
		readonly code:
			| "forbidden"
			| "not_found"
			| "conflict"
			| "validation_error"
			| "storage_unavailable",
		message: string,
	) {
		super(message);
	}
}
export function notFound(): never {
	throw new WorkbenchError(
		"not_found",
		"Record not found in this organization.",
	);
}
export function conflict(
	message = "The record has changed. Reload it and try again.",
): never {
	throw new WorkbenchError("conflict", message);
}
export function invalid(message: string): never {
	throw new WorkbenchError("validation_error", message);
}
function actorId(actor: Actor) {
	return actor.keyId ?? actor.userId;
}
function leaseActor(actor: Actor) {
	return actor.keyId ? `key:${actor.keyId}` : `user:${actor.userId}`;
}
export async function audit(
	tx: Transaction,
	actor: Actor,
	action: string,
	subjectId: string,
	revision?: number,
) {
	await appendAuditEvent(tx, {
		actor: { type: actor.keyId ? "api_key" : "user", id: actorId(actor) },
		action: `resaleflow.${action}`,
		subject: { type: "resaleflow", id: subjectId },
		outcome: "success",
		metadata: revision === undefined ? {} : { revision },
	});
}

export async function scoped<T>(
	actor: Actor,
	organizationId: string,
	write: boolean,
	run: (tx: Transaction, role: "owner" | "admin" | "member") => Promise<T>,
) {
	return db.transaction(async (tx) => {
		await setOrganizationTransactionBounds(tx);
		let context: Awaited<ReturnType<typeof resolveTenantContext>>;
		try {
			context = await resolveTenantContext(
				{ id: actor.userId },
				organizationId,
				tx,
				{ lock: true },
			);
		} catch (error) {
			if (error instanceof OrganizationError && error.code === "not-found")
				notFound();
			throw error;
		}
		if (write && context.role === "member")
			throw new WorkbenchError(
				"forbidden",
				"An organization owner or administrator must make this change.",
			);
		return run(tx, context.role);
	});
}

export async function listWorkspaces(actor: Actor) {
	return db.transaction(async (tx) => {
		await setOrganizationTransactionBounds(tx);
		const result = [];
		let cursor: string | undefined;
		do {
			const page: Awaited<ReturnType<typeof listOwnOrganizations>> =
				await listOwnOrganizations({ id: actor.userId }, tx, { cursor });
			for (const organization of page.items) {
				const context = await resolveTenantContext(
					{ id: actor.userId },
					organization.id,
					tx,
				);
				result.push({
					id: organization.id,
					name: organization.name,
					canEdit: context.role !== "member",
				});
			}
			cursor = page.nextCursor ?? undefined;
		} while (cursor && result.length < 100);
		return result;
	});
}

const pageSize = 30;
function page<T extends { id: string }>(rows: T[]) {
	return {
		items: rows.slice(0, pageSize),
		nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
	};
}
type ListTable =
	| typeof intakeBatches
	| typeof workingItems
	| typeof workRequests
	| typeof proposals;
function beforeRow(table: ListTable, organizationId: string, before?: string) {
	if (!before) return;
	return sql`(${table.createdAt}, ${table.id}) < (
    select ${table.createdAt}, ${table.id} from ${table}
    where ${table.organizationId} = ${organizationId} and ${table.id} = ${before}
  )`;
}
function requestView(row: typeof workRequests.$inferSelect, actor: Actor) {
	const { leaseActor: holder, leaseId, ...safe } = row;
	return { ...safe, leaseId: holder === leaseActor(actor) ? leaseId : null };
}

export const assetFields = {
	id: intakeAssets.id,
	batchId: intakeAssets.batchId,
	name: intakeAssets.name,
	group: intakeAssets.group,
	originalId: intakeAssets.originalId,
	recipe: intakeAssets.recipe,
	createdAt: intakeAssets.createdAt,
	bytes: intakeObjects.bytes,
	mediaType: intakeObjects.mediaType,
	sha256: intakeObjects.sha256,
};
async function getGroupingRevision(tx: Transaction, batchId: string) {
	const [row] = await tx
		.select({ revision: intakeGroupingRevisions.revision })
		.from(intakeGroupingRevisions)
		.where(eq(intakeGroupingRevisions.batchId, batchId))
		.orderBy(desc(intakeGroupingRevisions.revision))
		.limit(1);
	return row?.revision ?? 0;
}

export async function assetsByIds(
	tx: Transaction,
	organizationId: string,
	ids: string[],
) {
	if (new Set(ids).size !== ids.length) invalid("Select each asset only once.");
	if (!ids.length) return [];
	const rows = await tx
		.select(assetFields)
		.from(intakeAssets)
		.innerJoin(intakeObjects, eq(intakeAssets.objectId, intakeObjects.id))
		.where(
			and(
				eq(intakeAssets.organizationId, organizationId),
				inArray(intakeAssets.id, ids),
			),
		);
	const byId = new Map(rows.map((row) => [row.id, row]));
	return ids.map((id) => byId.get(id) ?? notFound());
}
function proposalAssetIds(item: ItemInput, proposal: ProposalInput) {
	return [
		...new Set([
			...proposal.images.map((image) => image.assetId),
			...item.assetIds,
		]),
	];
}
async function proposalAssets(
	tx: Transaction,
	organizationId: string,
	item: ItemInput,
	proposal: ProposalInput,
) {
	const ids = proposalAssetIds(item, proposal);
	const set = new Set(ids);
	const current = await assetsByIds(tx, organizationId, ids);
	const extra = new Set(
		current.flatMap((asset) =>
			asset.originalId && !set.has(asset.originalId) ? [asset.originalId] : [],
		),
	);
	return [...current, ...(await assetsByIds(tx, organizationId, [...extra]))];
}
function readiness(
	item: ItemInput,
	proposal: ProposalInput,
	assets: Awaited<ReturnType<typeof proposalAssets>>,
) {
	const blockers: string[] = [];
	if (assets.length > maxPackageAssets)
		blockers.push(
			"Keep the approved package within 80 files including original photos.",
		);
	if (
		assets.reduce((total, asset) => total + asset.bytes, 0) >
		maxPackageAssetBytes
	)
		blockers.push(
			"The approved package must fit within 64 MiB of source files and listing images.",
		);
	if (!proposal.description || !proposal.category)
		blockers.push("Add a description and category.");
	if (!proposal.condition || !proposal.conditionEvidence)
		blockers.push("Record condition and evidence.");
	if (proposal.price === null || !/[1-9]/.test(proposal.price))
		blockers.push("Enter a positive price.");
	if (proposal.questions.length)
		blockers.push("Resolve outstanding questions.");
	if (item.receipt !== "verified" && item.receipt !== "received")
		blockers.push("Confirm merchandise receipt.");
	if (proposal.quantity > item.quantity)
		blockers.push("Quantity exceeds the working item.");
	if (!proposal.images.some((image) => image.kind === "actual"))
		blockers.push("Include an actual product photo.");
	if (
		proposal.images.some(
			(image) =>
				image.rights === "unverified" ||
				(image.kind === "stock" && !image.source),
		)
	) {
		blockers.push("Confirm image rights and record stock image sources.");
	}
	return blockers;
}

export async function readWorkbench(actor: Actor, command: ReadCommand) {
	const { organizationId } = command;
	return scoped(actor, organizationId, false, async (tx, role) => {
		switch (command.action) {
			case "inbox.list":
				return page(
					await tx
						.select()
						.from(intakeBatches)
						.where(
							and(
								eq(intakeBatches.organizationId, organizationId),
								beforeRow(intakeBatches, organizationId, command.before),
							),
						)
						.orderBy(desc(intakeBatches.createdAt), desc(intakeBatches.id))
						.limit(pageSize + 1),
				);
			case "inbox.inspect": {
				const [batch] = await tx
					.select()
					.from(intakeBatches)
					.where(
						and(
							eq(intakeBatches.id, command.id),
							eq(intakeBatches.organizationId, organizationId),
						),
					);
				if (!batch) notFound();
				const groupingRevision = await getGroupingRevision(tx, batch.id);
				const assets = await tx
					.select({
						...assetFields,
						uploadGroup: intakeAssets.group,
						group: sql<string>`coalesce((
							select ${intakeGroupingRevisions.group} from ${intakeGroupingRevisions}
							where ${intakeGroupingRevisions.batchId} = ${intakeAssets.batchId}
								and ${intakeGroupingRevisions.revision} <= ${groupingRevision}
								and ${intakeGroupingRevisions.assetIds} ? ${intakeAssets.id}::text
							order by ${intakeGroupingRevisions.revision} desc limit 1
						), ${intakeAssets.group})`,
					})
					.from(intakeAssets)
					.innerJoin(intakeObjects, eq(intakeAssets.objectId, intakeObjects.id))
					.where(
						and(
							eq(intakeAssets.organizationId, organizationId),
							eq(intakeAssets.batchId, batch.id),
						),
					)
					.orderBy(intakeAssets.createdAt, intakeAssets.id);
				return { batch, assets, groupingRevision };
			}
			case "items.list":
				return page(
					await tx
						.select()
						.from(workingItems)
						.where(
							and(
								eq(workingItems.organizationId, organizationId),
								beforeRow(workingItems, organizationId, command.before),
							),
						)
						.orderBy(desc(workingItems.createdAt), desc(workingItems.id))
						.limit(pageSize + 1),
				);
			case "items.inspect": {
				const [item] = await tx
					.select()
					.from(workingItems)
					.where(
						and(
							eq(workingItems.id, command.id),
							eq(workingItems.organizationId, organizationId),
						),
					);
				if (!item) notFound();
				const versions = await tx
					.select()
					.from(itemVersions)
					.where(eq(itemVersions.itemId, item.id))
					.orderBy(desc(itemVersions.revision))
					.limit(50);
				const sources = await assetsByIds(
					tx,
					organizationId,
					item.data.assetIds,
				);
				return { workingItem: item, itemHistory: versions, sources };
			}
			case "requests.list":
				return page(
					(
						await tx
							.select()
							.from(workRequests)
							.where(
								and(
									eq(workRequests.organizationId, organizationId),
									beforeRow(workRequests, organizationId, command.before),
									command.status === "pending"
										? and(
												sql`${workRequests.input}->'assignee'->>'kind' = 'agent'`,
												or(
													eq(workRequests.state, "open"),
													and(
														eq(workRequests.state, "claimed"),
														sql`${workRequests.leaseUntil} <= now()`,
													),
												),
											)
										: undefined,
								),
							)
							.orderBy(desc(workRequests.createdAt), desc(workRequests.id))
							.limit(pageSize + 1)
					).map((row) => requestView(row, actor)),
				);
			case "requests.inspect": {
				const [row] = await tx
					.select()
					.from(workRequests)
					.where(
						and(
							eq(workRequests.id, command.id),
							eq(workRequests.organizationId, organizationId),
						),
					);
				if (!row) notFound();
				const events = await tx
					.select()
					.from(requestEvents)
					.where(eq(requestEvents.requestId, row.id))
					.orderBy(desc(requestEvents.revision))
					.limit(50);
				return { request: requestView(row, actor), events };
			}
			case "proposals.list":
				return page(
					await tx
						.select()
						.from(proposals)
						.where(
							and(
								eq(proposals.organizationId, organizationId),
								beforeRow(proposals, organizationId, command.before),
							),
						)
						.orderBy(desc(proposals.createdAt), desc(proposals.id))
						.limit(pageSize + 1),
				);
			case "proposals.inspect": {
				const [row] = await tx
					.select()
					.from(proposals)
					.where(
						and(
							eq(proposals.id, command.id),
							eq(proposals.organizationId, organizationId),
						),
					);
				if (!row) notFound();
				const [item] = await tx
					.select()
					.from(workingItems)
					.where(
						and(
							eq(workingItems.id, row.itemId),
							eq(workingItems.organizationId, organizationId),
						),
					);
				if (!item) notFound();
				const versions = await tx
					.select()
					.from(proposalVersions)
					.where(eq(proposalVersions.proposalId, row.id))
					.orderBy(desc(proposalVersions.revision))
					.limit(50);
				const reviews = await tx
					.select({
						revision: proposalReviews.revision,
						decision: proposalReviews.decision,
						note: proposalReviews.note,
						createdBy: proposalReviews.createdBy,
						createdAt: proposalReviews.createdAt,
					})
					.from(proposalReviews)
					.where(eq(proposalReviews.proposalId, row.id))
					.orderBy(desc(proposalReviews.revision))
					.limit(50);
				const assets = await proposalAssets(
					tx,
					organizationId,
					item.data,
					row.data,
				);
				const stock = await stockApprovalAssessment(
					tx,
					organizationId,
					item.data,
					row.data,
					assets,
				);
				return {
					proposal: row,
					item,
					versions,
					reviews,
					blockers: [
						...readiness(item.data, row.data, assets),
						...stock.blockers,
					],
					canReview: !actor.keyId && role !== "member",
				};
			}
			case "packages.export": {
				const [review] = await tx
					.select({ snapshot: proposalReviews.snapshot })
					.from(proposalReviews)
					.innerJoin(proposals, eq(proposalReviews.proposalId, proposals.id))
					.where(
						and(
							eq(proposals.organizationId, organizationId),
							eq(proposals.id, command.id),
							eq(proposalReviews.revision, command.revision),
						),
					);
				if (!review?.snapshot) notFound();
				return listingPackageSchema.parse(review.snapshot);
			}
		}
	});
}

type RequestWrite = Extract<WriteCommand, { action: `requests.${string}` }>;
async function changeRequest(
	tx: Transaction,
	actor: Actor,
	command: RequestWrite,
) {
	const { organizationId, id } = command;
	const predicate = and(
		eq(workRequests.organizationId, organizationId),
		eq(workRequests.id, id),
	);
	const [row] = await tx
		.select()
		.from(workRequests)
		.where(predicate)
		.for("update");
	if (command.action === "requests.create") {
		if (row) {
			if (isDeepStrictEqual(row.input, command.request))
				return requestView(row, actor);
			conflict("This request ID already has different content.");
		}
		if (command.request.batchId) {
			const [batch] = await tx
				.select({ id: intakeBatches.id })
				.from(intakeBatches)
				.where(
					and(
						eq(intakeBatches.organizationId, organizationId),
						eq(intakeBatches.id, command.request.batchId),
					),
				);
			if (!batch) notFound();
		}
		if (command.request.itemId) {
			const [item] = await tx
				.select({ id: workingItems.id })
				.from(workingItems)
				.where(
					and(
						eq(workingItems.organizationId, organizationId),
						eq(workingItems.id, command.request.itemId),
					),
				);
			if (!item) notFound();
		}
		const [created] = await tx
			.insert(workRequests)
			.values({
				id,
				organizationId,
				input: command.request,
				state: "open",
				revision: 1,
				createdBy: actorId(actor),
			})
			.onConflictDoNothing()
			.returning();
		if (!created) conflict("Request already exists. Reload it and try again.");
		await tx.insert(requestEvents).values({
			requestId: id,
			revision: 1,
			action: "create",
			actor: actorId(actor),
		});
		await audit(tx, actor, command.action, id, 1);
		return requestView(created, actor);
	}
	if (!row) notFound();
	if (row.revision !== command.expectedRevision) conflict();
	const [clock] = await tx
		.select({
			now: sql<Date>`clock_timestamp()`.mapWith(workRequests.leaseUntil),
		})
		.from(workRequests)
		.where(predicate);
	const now = clock.now;
	const expiry = new Date(now.getTime() + 15 * 60_000);
	const unsetLease = { leaseId: null, leaseUntil: null, leaseActor: null };
	let update: Partial<typeof workRequests.$inferInsert>;
	let content: string | null = null;
	switch (command.action) {
		case "requests.claim":
			if (
				row.input.assignee.kind !== "agent" ||
				(row.state !== "open" &&
					!(row.state === "claimed" && row.leaseUntil && row.leaseUntil <= now))
			) {
				conflict("This request is unavailable for an agent claim.");
			}
			update = {
				state: "claimed",
				leaseId: randomUUID(),
				leaseActor: leaseActor(actor),
				leaseUntil: expiry,
			};
			break;
		case "requests.checkpoint":
		case "requests.submit":
			if (
				row.state !== "claimed" ||
				row.leaseId !== command.leaseId ||
				row.leaseActor !== leaseActor(actor) ||
				!row.leaseUntil ||
				row.leaseUntil <= now
			) {
				conflict("An active lease held by this credential is required.");
			}
			if (command.action === "requests.checkpoint") {
				content = command.checkpoint;
				update = { checkpoint: content, leaseUntil: expiry };
			} else {
				content = command.result;
				update = { state: "submitted", result: content, ...unsetLease };
			}
			break;
		case "requests.respond":
			if (actor.keyId)
				throw new WorkbenchError(
					"forbidden",
					"Human responses require a browser session.",
				);
			if (row.input.assignee.kind !== "human" || row.state !== "open")
				conflict("This request is unavailable for a human response.");
			content = command.result;
			update = { state: "submitted", result: content };
			break;
		case "requests.review":
			if (actor.keyId)
				throw new WorkbenchError(
					"forbidden",
					"Review requires a human session.",
				);
			if (row.state !== "submitted")
				conflict("Only submitted requests can be reviewed.");
			content = command.note;
			update = {
				state: command.decision === "accept" ? "closed" : "open",
				note: content,
				checkpoint: null,
			};
			break;
	}
	const revision = row.revision + 1;
	const [updated] = await tx
		.update(workRequests)
		.set({ ...update, revision })
		.where(predicate)
		.returning();
	await tx.insert(requestEvents).values({
		requestId: id,
		revision,
		action:
			command.action === "requests.review"
				? command.decision
				: command.action.slice(9),
		actor: actorId(actor),
		content,
	});
	await audit(tx, actor, command.action, id, revision);
	return requestView(updated, actor);
}

async function linkedInvoiceLines(
	tx: Transaction,
	organizationId: string,
	item: ItemInput,
) {
	if (!item.invoiceLines?.length) return [];
	const reviewIds = [
		...new Set(item.invoiceLines.map((link) => link.reviewId)),
	];
	const reviews = await tx
		.select()
		.from(invoiceReviews)
		.where(
			and(
				eq(invoiceReviews.organizationId, organizationId),
				inArray(invoiceReviews.id, reviewIds),
			),
		);
	const byId = new Map(reviews.map((review) => [review.id, review]));
	const keys = new Set<string>();
	return item.invoiceLines.map((link) => {
		const record = byId.get(link.reviewId);
		if (!record || !item.assetIds.includes(record.assetId))
			invalid(
				"Link the original document asset before assigning its invoice line.",
			);
		const document = record.review.document;
		const line = document.lines.find((line) => line.id === link.lineId);
		if (!line?.orderedQuantity || link.quantity > line.orderedQuantity)
			invalid(
				"The invoice line is missing a usable ordered quantity or is over-assigned.",
			);
		const key = JSON.stringify([document.source.sha256, line.id]);
		if (keys.has(key))
			invalid("Assign each source invoice line only once per item.");
		keys.add(key);
		return {
			...link,
			assetId: record.assetId,
			documentHash: document.source.sha256,
			reviewHash: record.inputHash,
			supplierName: document.supplier?.name ?? null,
			documentNumber: document.documentNumber,
			description: line.description,
			orderedQuantity: line.orderedQuantity,
			currencyCode: document.currency?.code ?? null,
			unitPrice: line.unitPrice,
		};
	});
}

async function checkInvoiceQuantities(
	tx: Transaction,
	organizationId: string,
	itemId: string,
	lines: Awaited<ReturnType<typeof linkedInvoiceLines>>,
) {
	if (!lines.length) return;
	const hashes = [...new Set(lines.map((line) => line.documentHash))];
	const { rows } = await tx.execute<{
		source_hash: string;
		line_id: string;
		allocated: string;
	}>(sql`
    select review.review #>> '{document,source,sha256}' as source_hash,
      link.value->>'lineId' as line_id, sum((link.value->>'quantity')::integer)::text as allocated
    from ${workingItems} as item
    cross join lateral jsonb_array_elements(coalesce(item.data->'invoiceLines', '[]'::jsonb)) as link(value)
    join ${invoiceReviews} as review on review.id::text = link.value->>'reviewId'
      and review.organization_id = item.organization_id
    where item.organization_id = ${organizationId} and item.id <> ${itemId}
      and review.review #>> '{document,source,sha256}' in (${sql.join(
				hashes.map((digest) => sql`${digest}`),
				sql`, `,
			)})
    group by 1,2
  `);
	const allocated = new Map(
		rows.map((row) => [
			JSON.stringify([row.source_hash, row.line_id]),
			BigInt(row.allocated),
		]),
	);
	for (const line of lines) {
		const used =
			allocated.get(JSON.stringify([line.documentHash, line.lineId])) ?? 0n;
		if (used + BigInt(line.quantity) > BigInt(line.orderedQuantity)) {
			conflict(
				"This invoice line already has assigned quantities that exceed the documented order when combined with this entry.",
			);
		}
	}
}

type ItemWrite = Extract<WriteCommand, { action: `items.${string}` }>;
async function changeItem(tx: Transaction, actor: Actor, command: ItemWrite) {
	const { id, organizationId, item } = command;
	// Serialize item association changes with other changes in this workspace.
	await tx.execute(
		sql`select pg_advisory_xact_lock(hashtextextended(${`resaleflow:working-items:${organizationId}`}, 0))`,
	);
	const predicate = and(
		eq(workingItems.id, id),
		eq(workingItems.organizationId, organizationId),
	);
	const [previous] = await tx
		.select()
		.from(workingItems)
		.where(predicate)
		.for("update");
	await assetsByIds(tx, organizationId, item.assetIds);
	await checkInvoiceQuantities(
		tx,
		organizationId,
		id,
		await linkedInvoiceLines(tx, organizationId, item),
	);
	let row: typeof workingItems.$inferSelect | undefined;
	if (command.action === "items.create") {
		if (previous) {
			if (previous.revision === 1 && isDeepStrictEqual(previous.data, item))
				return previous;
			conflict("This item ID already exists.");
		}
		[row] = await tx
			.insert(workingItems)
			.values({
				id,
				organizationId,
				data: item,
				revision: 1,
				createdBy: actorId(actor),
			})
			.onConflictDoNothing()
			.returning();
	} else {
		if (!previous) notFound();
		if (previous.revision !== command.expectedRevision) conflict();
		[row] = await tx
			.update(workingItems)
			.set({ data: item, revision: previous.revision + 1 })
			.where(predicate)
			.returning();
	}
	if (!row) conflict();
	await tx.insert(itemVersions).values({
		itemId: id,
		revision: row.revision,
		data: item,
		createdBy: actorId(actor),
	});
	await audit(tx, actor, command.action, id, row.revision);
	return row;
}

type ProposalWrite = Extract<WriteCommand, { action: `proposals.${string}` }>;
async function changeProposal(
	tx: Transaction,
	actor: Actor,
	command: ProposalWrite,
) {
	const { id, organizationId } = command;
	const predicate = and(
		eq(proposals.id, id),
		eq(proposals.organizationId, organizationId),
	);
	const [previous] = await tx
		.select()
		.from(proposals)
		.where(predicate)
		.for("update");
	const itemId =
		command.action === "proposals.create" ? command.itemId : previous?.itemId;
	if (!itemId) notFound();
	const [item] = await tx
		.select()
		.from(workingItems)
		.where(
			and(
				eq(workingItems.id, itemId),
				eq(workingItems.organizationId, organizationId),
			),
		)
		.for("share");
	if (!item) notFound();

	if (command.action === "proposals.review") {
		if (actor.keyId)
			throw new WorkbenchError(
				"forbidden",
				"Listing review requires a human session.",
			);
		if (!previous) notFound();
		if (
			previous.revision !== command.expectedRevision ||
			previous.state !== "draft" ||
			item.revision !== command.expectedItemRevision
		)
			conflict();
		let snapshot: ReturnType<typeof listingPackageSchema.parse> | null = null;
		let stockEvidence: StockApprovalEvidence[] | null = null;
		if (command.decision === "approve")
			await lockStockMedia(tx, organizationId);
		const now = new Date();
		if (command.decision === "approve") {
			const assets = await proposalAssets(
				tx,
				organizationId,
				item.data,
				previous.data,
			);
			const stock = await stockApprovalAssessment(
				tx,
				organizationId,
				item.data,
				previous.data,
				assets,
			);
			const blockers = [
				...readiness(item.data, previous.data, assets),
				...stock.blockers,
			];
			if (blockers.length) invalid(blockers.join(" "));
			stockEvidence = stock.evidence.length ? stock.evidence : null;
			snapshot = listingPackageSchema.parse({
				format: "resaleflow.listing-package/1",
				marketplace: "ebay",
				proposalId: id,
				revision: previous.revision,
				approvedAt: now.toISOString(),
				approvedBy: actor.userId,
				itemId,
				itemRevision: item.revision,
				item: item.data,
				listing: previous.data,
				acquisitionLines: await linkedInvoiceLines(
					tx,
					organizationId,
					item.data,
				),
				assets: assets.map(
					({ id, sha256, name, mediaType, bytes, originalId, recipe }) => ({
						assetId: id,
						sha256,
						name,
						mediaType,
						bytes,
						...(originalId ? { originalId, recipe } : {}),
					}),
				),
			});
			if (
				Buffer.byteLength(JSON.stringify(snapshot, null, 2), "utf8") >
				maxPackageManifestBytes
			)
				invalid("The approved manifest exceeds 256 KiB.");
		}
		await tx.insert(proposalReviews).values({
			proposalId: id,
			revision: previous.revision,
			decision: command.decision,
			note: command.note,
			snapshot,
			stockEvidence,
			createdAt: now,
			createdBy: actor.userId,
		});
		const [updated] = await tx
			.update(proposals)
			.set({ state: command.decision === "approve" ? "approved" : "rejected" })
			.where(predicate)
			.returning();
		await audit(tx, actor, command.action, id, previous.revision);
		return updated;
	}

	const data = command.proposal;
	const images = await assetsByIds(
		tx,
		organizationId,
		data.images.map((image) => image.assetId),
	);
	if (images.some((image) => !image.mediaType.startsWith("image/")))
		invalid("Listing images must be raster image assets.");
	let row: typeof proposals.$inferSelect | undefined;
	if (command.action === "proposals.create") {
		if (previous) {
			if (
				previous.revision === 1 &&
				previous.itemId === itemId &&
				isDeepStrictEqual(previous.data, data)
			)
				return previous;
			conflict("This proposal ID already exists.");
		}
		[row] = await tx
			.insert(proposals)
			.values({
				id,
				itemId,
				organizationId,
				data,
				revision: 1,
				state: "draft",
				createdBy: actorId(actor),
			})
			.onConflictDoNothing()
			.returning();
	} else {
		if (!previous) notFound();
		if (previous.revision !== command.expectedRevision) conflict();
		[row] = await tx
			.update(proposals)
			.set({ data, state: "draft", revision: previous.revision + 1 })
			.where(predicate)
			.returning();
	}
	if (!row) conflict();
	await tx.insert(proposalVersions).values({
		proposalId: id,
		revision: row.revision,
		data,
		createdBy: actorId(actor),
	});
	await audit(tx, actor, command.action, id, row.revision);
	return row;
}

export async function writeWorkbench(actor: Actor, command: WriteCommand) {
	const { organizationId } = command;
	return scoped(actor, organizationId, true, async (tx) => {
		switch (command.action) {
			case "inbox.create": {
				const [row] = await tx
					.insert(intakeBatches)
					.values({
						...command.batch,
						id: command.id,
						organizationId,
						createdBy: actorId(actor),
					})
					.onConflictDoNothing()
					.returning();
				if (row) {
					await audit(tx, actor, command.action, row.id);
					return row;
				}
				const [existing] = await tx
					.select()
					.from(intakeBatches)
					.where(
						and(
							eq(intakeBatches.id, command.id),
							eq(intakeBatches.organizationId, organizationId),
						),
					);
				if (
					existing &&
					existing.title === command.batch.title &&
					existing.instructions === command.batch.instructions &&
					isDeepStrictEqual(existing.urls, command.batch.urls)
				)
					return existing;
				return conflict("This batch ID already exists.");
			}
			case "inbox.regroup": {
				const [batch] = await tx
					.select({ id: intakeBatches.id })
					.from(intakeBatches)
					.where(
						and(
							eq(intakeBatches.id, command.batchId),
							eq(intakeBatches.organizationId, organizationId),
						),
					)
					.for("update");
				if (!batch) notFound();

				const assetIds = [...command.assetIds].sort();
				const [existing] = await tx
					.select()
					.from(intakeGroupingRevisions)
					.where(
						and(
							eq(intakeGroupingRevisions.id, command.id),
							eq(intakeGroupingRevisions.batchId, batch.id),
						),
					);
				if (existing) {
					if (
						existing.revision === command.expectedRevision + 1 &&
						existing.group === command.group &&
						isDeepStrictEqual(existing.assetIds, assetIds)
					)
						return existing;
					conflict("This grouping change ID already exists.");
				}

				const revision = await getGroupingRevision(tx, batch.id);
				if (revision !== command.expectedRevision)
					conflict(
						"The batch groups changed. Reload the batch and review your selection.",
					);
				const assets = await assetsByIds(tx, organizationId, assetIds);
				if (assets.some((asset) => asset.batchId !== batch.id)) notFound();
				const [saved] = await tx
					.insert(intakeGroupingRevisions)
					.values({
						id: command.id,
						batchId: batch.id,
						revision: revision + 1,
						assetIds,
						group: command.group,
						createdBy: actorId(actor),
					})
					.onConflictDoNothing()
					.returning();
				if (!saved) conflict("This grouping change ID already exists.");
				await audit(tx, actor, command.action, batch.id, saved.revision);
				return saved;
			}
			case "items.create":
			case "items.revise":
				return changeItem(tx, actor, command);
			case "requests.create":
			case "requests.claim":
			case "requests.checkpoint":
			case "requests.submit":
			case "requests.respond":
			case "requests.review":
				return changeRequest(tx, actor, command);
			case "proposals.create":
			case "proposals.revise":
			case "proposals.review":
				return changeProposal(tx, actor, command);
		}
	});
}
