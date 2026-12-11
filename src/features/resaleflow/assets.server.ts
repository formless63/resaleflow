import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { ApiHttpError } from "#/integrations/api-platform/responses";
import { getApplicationStorage } from "#/lib/storage.server";
import { type AssetInput, maxAssetBytes } from "./contracts";
import { intakeAssets, intakeBatches, intakeObjects } from "./schema";
import {
	type Actor,
	assetsByIds,
	audit,
	conflict,
	invalid,
	notFound,
	scoped,
	WorkbenchError,
} from "./workbench.server";

function equivalentRecipe(retained: string, incoming: string) {
	if (retained === incoming) return true;
	try {
		return isDeepStrictEqual(JSON.parse(retained), JSON.parse(incoming));
	} catch {
		return false;
	}
}

export async function boundedUpload(request: Request) {
	const declared = request.headers.get("content-length");
	const tooLarge = () =>
		new ApiHttpError(
			413,
			"payload_too_large",
			"Files must be 16 MiB or smaller.",
		);
	if (
		declared !== null &&
		(!/^\d+$/.test(declared) || Number(declared) > maxAssetBytes)
	)
		throw tooLarge();
	const reader = request.body?.getReader();
	if (!reader) invalid("Choose a non-empty file.");
	const chunks: Uint8Array[] = [];
	let size = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const deadline = new Promise<never>((_, reject) => {
			timer = setTimeout(
				() =>
					reject(new ApiHttpError(408, "request_timeout", "Upload timed out.")),
				30_000,
			);
		});
		while (true) {
			const chunk = await Promise.race([reader.read(), deadline]);
			if (chunk.done) break;
			size += chunk.value.byteLength;
			if (size > maxAssetBytes) throw tooLarge();
			chunks.push(chunk.value);
		}
	} finally {
		clearTimeout(timer);
		void reader.cancel().catch(() => {});
	}
	if (size === 0) invalid("Choose a non-empty file.");
	return Buffer.concat(chunks, size);
}

export function classifyAsset(name: string, bytes: Buffer) {
	if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
		return "image/jpeg";
	if (
		bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
	)
		return "image/png";
	if (
		bytes.toString("ascii", 0, 4) === "RIFF" &&
		bytes.toString("ascii", 8, 12) === "WEBP"
	)
		return "image/webp";
	if (bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
	const type = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
	if (
		type === "xlsx" &&
		bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))
	)
		return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
	if (bytes.length >= 16 && bytes.toString("ascii", 4, 8) === "ftyp") {
		const end = bytes.readUInt32BE(0);
		if (end >= 16 && end <= Math.min(256, bytes.length) && end % 4 === 0) {
			const brands = [bytes.toString("ascii", 8, 12)];
			for (let index = 16; index < end; index += 4)
				brands.push(bytes.toString("ascii", index, index + 4));
			if (brands.includes("avif")) return "image/avif";
			if (brands.some((brand) => ["heic", "heix"].includes(brand)))
				return "image/heic";
		}
	}
	if (["49492a00", "4d4d002a"].includes(bytes.subarray(0, 4).toString("hex")))
		return "image/tiff";
	if (type === "csv" || type === "tsv" || type === "eml" || type === "txt") {
		try {
			new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			invalid("Text inputs must use UTF-8.");
		}
		if (bytes.includes(0)) invalid("Text inputs may not contain NUL bytes.");
		return {
			csv: "text/csv",
			tsv: "text/tab-separated-values",
			eml: "message/rfc822",
			txt: "text/plain",
		}[type];
	}
	invalid(
		"Supported file types are JPEG, PNG, WebP, HEIC, AVIF, TIFF, PDF, XLSX, CSV, TSV, EML and TXT.",
	);
}

export async function uploadAsset(
	actor: Actor,
	input: AssetInput,
	request: Request,
) {
	const { organizationId, batchId, group, originalId, recipe } = input;
	const name = input.name
		.split("")
		.filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
		.join("")
		.replaceAll("\\", "/")
		.split("/")
		.at(-1)
		?.trim();
	if (!name) invalid("The file needs a name.");
	const batchPredicate = and(
		eq(intakeBatches.id, batchId),
		eq(intakeBatches.organizationId, organizationId),
	);
	await scoped(actor, organizationId, true, async (tx) => {
		const [batch] = await tx
			.select({ id: intakeBatches.id })
			.from(intakeBatches)
			.where(batchPredicate);
		if (!batch) notFound();
	});

	const bytes = await boundedUpload(request);
	const mediaType = classifyAsset(name, bytes);
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	const objectPredicate = and(
		eq(intakeObjects.organizationId, organizationId),
		eq(intakeObjects.sha256, sha256),
	);
	let staged: { id: string; key: string } | undefined;
	let recipeSource: string | undefined;
	if (originalId) {
		try {
			recipeSource = z
				.looseObject({
					schemaVersion: z.union([z.literal(1), z.literal(2)]),
					sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
				})
				.parse(JSON.parse(recipe)).sourceSha256;
		} catch {
			invalid(
				"A derivative recipe requires schema version 1 or 2 and the original SHA-256.",
			);
		}
	}
	const existing = await scoped(actor, organizationId, true, async (tx) => {
		if (originalId) {
			const [original] = await assetsByIds(tx, organizationId, [originalId]);
			if (
				original.batchId !== batchId ||
				original.originalId ||
				!original.mediaType.startsWith("image/") ||
				!mediaType.startsWith("image/")
			) {
				invalid("Choose an original image from this batch for the derivative.");
			}
			if (recipeSource !== original.sha256)
				conflict("The recipe digest does not match the selected original.");
			if (original.sha256 === sha256)
				invalid("The derivative is identical to its original.");
		}
		const [object] = await tx
			.select()
			.from(intakeObjects)
			.where(objectPredicate);
		return object;
	});
	if (!existing) {
		try {
			const storage = getApplicationStorage();
			const key = storage.createKey("resaleflow-originals");
			await storage.putObject(key, bytes, {
				contentType: "application/octet-stream",
				contentLength: bytes.length,
				signal: AbortSignal.timeout(30_000),
			});
			staged = { id: randomUUID(), key };
		} catch {
			throw new WorkbenchError(
				"storage_unavailable",
				"Object storage could not save the file.",
			);
		}
	}
	const result = await scoped(actor, organizationId, true, async (tx) => {
		const [batch] = await tx
			.select({ id: intakeBatches.id })
			.from(intakeBatches)
			.where(batchPredicate)
			.for("update");
		if (!batch) notFound();
		const [{ count }] = await tx
			.select({ count: sql<number>`count(*)::integer` })
			.from(intakeAssets)
			.where(eq(intakeAssets.batchId, batchId));
		if (staged) {
			await tx
				.insert(intakeObjects)
				.values({
					...staged,
					organizationId,
					sha256,
					mediaType,
					bytes: bytes.length,
				})
				.onConflictDoNothing({
					target: [intakeObjects.organizationId, intakeObjects.sha256],
				});
		}
		const [object] = await tx
			.select()
			.from(intakeObjects)
			.where(objectPredicate);
		if (!object) conflict();
		const [prior] = await tx
			.select()
			.from(intakeAssets)
			.where(
				and(
					eq(intakeAssets.batchId, batchId),
					eq(intakeAssets.objectId, object.id),
					eq(intakeAssets.group, group),
				),
			);
		if (
			prior &&
			(prior.originalId !== (originalId ?? null) ||
				!equivalentRecipe(prior.recipe, recipe))
		) {
			conflict("These bytes are already attached with different provenance.");
		}
		let assetId = prior?.id;
		if (!assetId) {
			if (count >= 240) invalid("This batch has reached the 240-file limit.");
			assetId = randomUUID();
			await tx.insert(intakeAssets).values({
				id: assetId,
				organizationId,
				batchId,
				objectId: object.id,
				name,
				group,
				originalId,
				recipe,
				createdBy: actor.keyId ?? actor.userId,
			});
			await audit(
				tx,
				actor,
				originalId ? "assets.derivative" : "assets.upload",
				assetId,
			);
		}
		const [asset] = await assetsByIds(tx, organizationId, [assetId]);
		return {
			data: asset,
			duplicate: Boolean(
				prior || existing || (staged && staged.id !== object.id),
			),
			cleanStaged: staged && staged.id !== object.id,
		};
	});
	// Only discard a staged object after a successful commit confirms it has no reference.
	if (result.cleanStaged && staged) {
		await getApplicationStorage()
			.deleteObject(staged.key, AbortSignal.timeout(5_000))
			.catch(() => {});
	}
	return { data: result.data, duplicate: result.duplicate };
}

export async function getAsset(
	actor: Actor,
	organizationId: string,
	id: string,
	attachment: boolean,
	signal = AbortSignal.timeout(30_000),
) {
	const asset = await scoped(actor, organizationId, false, async (tx) => {
		const [row] = await tx
			.select({
				name: intakeAssets.name,
				bytes: intakeObjects.bytes,
				mediaType: intakeObjects.mediaType,
				key: intakeObjects.key,
				sha256: intakeObjects.sha256,
			})
			.from(intakeAssets)
			.innerJoin(intakeObjects, eq(intakeAssets.objectId, intakeObjects.id))
			.where(
				and(
					eq(intakeAssets.organizationId, organizationId),
					eq(intakeAssets.id, id),
				),
			);
		if (!row) notFound();
		return row;
	});
	const object = await getApplicationStorage()
		.getObject(asset.key, { signal })
		.catch(() => {
			throw new WorkbenchError(
				"storage_unavailable",
				"Object storage could not read the file.",
			);
		});
	if (!object.body)
		throw new WorkbenchError(
			"storage_unavailable",
			"Object storage returned no file.",
		);
	const inline =
		!attachment &&
		["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(
			asset.mediaType,
		);
	const encodedName = encodeURIComponent(asset.name).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16)}`,
	);
	return new Response(object.body.transformToWebStream(), {
		headers: {
			"Cache-Control": "private, no-store",
			"X-Content-Type-Options": "nosniff",
			"Cross-Origin-Resource-Policy": "same-origin",
			...(inline && asset.mediaType.startsWith("image/")
				? {}
				: { "Content-Security-Policy": "sandbox; default-src 'none'" }),
			"Content-Type": inline ? asset.mediaType : "application/octet-stream",
			"Content-Length": String(asset.bytes),
			ETag: `"${asset.sha256}"`,
			"Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodedName}`,
		},
	});
}
