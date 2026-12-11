import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import { ApiHttpError } from "#/integrations/api-platform/responses";
import { assertTransactionalJobsDatabase } from "#/integrations/jobs/boss.server";
import { defineJob } from "#/integrations/jobs/types";
import {
	imageDigest,
	type StudioRequest,
	studioBulkLimit,
	type studioBulkRequest,
	studioBulkStatus,
	studioSaveRequest,
	studioSaveStatus,
} from "./image-studio-contracts";
import { type Actor, conflict, notFound, scoped } from "./workbench.server";

const queueName = "resaleflow.studio-save";
const payload = z.strictObject({
	userId: z.string().min(1).max(128),
	input: studioSaveRequest,
	bulk: z
		.strictObject({
			id: z.uuid(),
			batchId: z.uuid(),
			count: z.int().min(1).max(studioBulkLimit),
		})
		.optional(),
});
const derivativeReceipt = z.object({ assetId: z.uuid(), sha256: imageDigest });
const config = {
	deleteAfterSeconds: 604_800,
	expireInSeconds: 90,
	retryLimit: 3,
	retryDelay: 10,
};

function jobSavingEnabled() {
	const executable = process.env.RESALEFLOW_IMAGE_TOOLBOX;
	const configured =
		process.env.RESALEFLOW_IMAGE_DURABLE === "1" &&
		!!executable &&
		isAbsolute(executable);
	if (!configured) return false;
	try {
		assertTransactionalJobsDatabase();
		return true;
	} catch {
		return false;
	}
}

export const studioJobs = {
	[queueName]: defineJob({
		payload,
		queue: config,
		async handler({ userId, input }, context) {
			const { renderStudioImage } = await import("./image-studio.server");
			const result = await renderStudioImage(
				{ userId },
				input,
				context?.signal ?? AbortSignal.timeout(75_000),
			);
			if (result instanceof Response)
				throw new Error("Invalid studio save receipt.");
			return { assetId: result.data.id, sha256: result.data.sha256 };
		},
	}),
};

type BackgroundRequest = Extract<
	StudioRequest,
	{
		action: "saveOptions" | "saveStatus" | "queueSave";
	}
>;

export async function studioBackgroundSave(
	actor: Actor,
	input: BackgroundRequest,
) {
	const { organizationId, assetId, action } = input;
	await scoped(actor, organizationId, true, async () => {});
	if (action === "saveOptions") return { enabled: jobSavingEnabled() };
	if (action === "queueSave" && !jobSavingEnabled()) {
		throw new ApiHttpError(
			503,
			"internal_error",
			"Background image saving is disabled on this host.",
		);
	}
	const { getJobsClient } = await import("#/integrations/jobs/client.server");
	const boss = await getJobsClient();
	const find = async (db?: ReturnType<typeof fromDrizzle>) => {
		const [job] = await boss.findJobs<z.infer<typeof payload>>(queueName, {
			id: input.jobId,
			limit: 1,
			...(db && { db }),
		});
		if (
			job &&
			(job.data.userId !== actor.userId ||
				job.data.input.organizationId !== organizationId ||
				job.data.input.assetId !== assetId)
		)
			notFound();
		return job;
	};
	if (action === "saveStatus") {
		const job = await find();
		if (!job) notFound();
		return studioSaveStatus.parse({ jobId: job.id, state: job.state });
	}
	const { jobId, action: _action, ...fields } = input;
	const save = studioSaveRequest.parse({ ...fields, action: "save" });
	const jobData = payload.parse({ userId: actor.userId, input: save });
	const { validateStudioInput } = await import("./image-studio.server");
	await validateStudioInput(actor, save);
	return scoped(actor, organizationId, true, async (tx) => {
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtextextended(${`${queueName}:${actor.userId}`}, 0))`,
		);
		const db = fromDrizzle(tx, sql);
		const previous = await find(db);
		if (!previous) {
			const waiting = await boss.findJobs(queueName, {
				data: { userId: actor.userId },
				limit: 8,
				queued: true,
				db,
			});
			if (waiting.length >= 8)
				throw new ApiHttpError(
					429,
					"rate_limited",
					"Your background image queue is full.",
				);
			const id = await boss.send(queueName, jobData, {
				...config,
				id: jobId,
				db,
			});
			if (id) return studioSaveStatus.parse({ jobId: id, state: "created" });
		}
		const existing = previous ?? (await find(db));
		if (!existing || !isDeepStrictEqual(existing.data, jobData))
			conflict("This request already identifies a different background save.");
		return studioSaveStatus.parse({ jobId, state: existing.state });
	});
}

export async function studioBulkSave(
	actor: Actor,
	request: z.infer<typeof studioBulkRequest>,
) {
	const { action, organizationId, batchId, bulkId } = request;
	await scoped(actor, organizationId, true, async () => {});
	if (action !== "bulkSaveStatus" && !jobSavingEnabled())
		throw new ApiHttpError(
			503,
			"internal_error",
			"Background image saving is disabled on this host.",
		);
	const { getJobsClient } = await import("#/integrations/jobs/client.server");
	const boss = await getJobsClient();
	const filter = {
		userId: actor.userId,
		bulk: { id: bulkId, batchId },
		input: { organizationId },
	};

	const submissions: { id: string; data: z.infer<typeof payload> }[] = [];
	if (action === "queueBulkSave") {
		const { validateStudioInput } = await import("./image-studio.server");
		for (const { jobId, ...entry } of request.entries) {
			const input = studioSaveRequest.parse({
				...entry,
				action: "save",
				organizationId,
			});
			const { original } = await validateStudioInput(actor, input);
			if (original.batchId !== batchId) notFound();
			submissions.push({
				id: jobId,
				data: {
					userId: actor.userId,
					input,
					bulk: { id: bulkId, batchId, count: request.entries.length },
				},
			});
		}
	}

	return scoped(actor, organizationId, true, async (tx) => {
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtextextended(${`${queueName}:${actor.userId}`}, 0))`,
		);
		const db = fromDrizzle(tx, sql);
		const find = () =>
			boss.findJobs<z.infer<typeof payload>>(queueName, {
				data: filter,
				limit: studioBulkLimit + 1,
				db,
			});
		let jobs = await find();
		if (action === "queueBulkSave") {
			if (jobs.length) {
				const previous = new Map(jobs.map((job) => [job.id, job.data]));
				if (
					jobs.length !== submissions.length ||
					submissions.some(
						({ id, data }) => !isDeepStrictEqual(previous.get(id), data),
					)
				)
					conflict(
						"This bulk run ID already identifies different reviewed previews.",
					);
			} else {
				const waiting = await boss.findJobs(queueName, {
					data: { userId: actor.userId },
					queued: true,
					limit: studioBulkLimit,
					db,
				});
				if (waiting.length + submissions.length > studioBulkLimit)
					throw new ApiHttpError(
						429,
						"rate_limited",
						"Your background image queue cannot fit this run yet.",
					);
				for (const { id, data } of submissions) {
					if (!(await boss.send(queueName, data, { ...config, id, db })))
						conflict(
							"An image job ID is already in use. No jobs from this run were added.",
						);
				}
				jobs = await find();
			}
		}
		if (!jobs.length) notFound();
		if (jobs.some((job) => job.data.bulk?.count !== jobs.length))
			conflict("Some entries in this bulk run have expired.");
		if (action === "retryBulkSave") {
			const failed = jobs
				.filter((job) => job.state === "failed")
				.map((job) => job.id);
			if (failed.length) {
				const waiting = await boss.findJobs(queueName, {
					data: { userId: actor.userId },
					queued: true,
					limit: studioBulkLimit,
					db,
				});
				if (waiting.length + failed.length > studioBulkLimit)
					throw new ApiHttpError(
						429,
						"rate_limited",
						"Your background image queue cannot fit these retries yet.",
					);
				await boss.retry(queueName, failed, { db });
				jobs = await find();
			}
		}
		return studioBulkStatus.parse({
			bulkId,
			entries: jobs.map((job) => ({
				jobId: job.id,
				assetId: job.data.input.assetId,
				state: job.state,
				derivative:
					job.state === "completed"
						? derivativeReceipt.parse(job.output)
						: undefined,
			})),
		});
	});
}
