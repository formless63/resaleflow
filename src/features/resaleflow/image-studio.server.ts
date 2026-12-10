import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ApiHttpError } from "#/integrations/api-platform/responses";
import { boundedUpload, getAsset, uploadAsset } from "./assets.server";
import { assetInput, maxAssetBytes } from "./contracts";
import {
	imageDigest,
	type StudioRenderRequest,
} from "./image-studio-contracts";
import {
	type Actor,
	assetsByIds,
	conflict,
	invalid,
	scoped,
} from "./workbench.server";

const run = promisify(execFile);
const hash = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");
const outputSchema = z.object({
	sha256: imageDigest,
	bytes: z.int().positive(),
});
const maskReceipt = z.object({
	mask_sha256: imageDigest,
	mask_bytes: z.int().positive(),
});
const rendererReceipt = z.object({
	output: outputSchema,
	width: z.int().positive(),
	height: z.int().positive(),
});
let activeRenders = 0;

async function sourceBytes(
	actor: Actor,
	organizationId: string,
	id: string,
	sha256: string,
	signal: AbortSignal,
) {
	const response = await getAsset(actor, organizationId, id, true, signal);
	const bytes = await boundedUpload(
		new Request("http://localhost/studio-source", {
			method: "POST",
			body: response.body,
			headers: {
				"Content-Length": response.headers.get("Content-Length") ?? "",
			},
			duplex: "half",
		} as RequestInit),
	);
	if (hash(bytes) !== sha256)
		throw new ApiHttpError(
			503,
			"storage_unavailable",
			"The retained image did not match its recorded digest.",
		);
	return bytes;
}

export async function validateStudioInput(
	actor: Actor,
	input: StudioRenderRequest,
) {
	const { organizationId, assetId, action } = input;
	const maskId =
		action === "preview" || action === "save" ? input.maskId : undefined;
	const [original, mask] = await scoped(
		actor,
		organizationId,
		action === "save",
		(tx) =>
			assetsByIds(tx, organizationId, maskId ? [assetId, maskId] : [assetId]),
	);
	if (original.originalId || !original.mediaType.startsWith("image/"))
		invalid("Choose an original raster image.");
	const recipe =
		action === "original" || action === "mask"
			? { schemaVersion: 2, sourceSha256: original.sha256, maxDimension: 1400 }
			: input.recipe;
	if (recipe.sourceSha256 !== original.sha256)
		conflict("The recipe does not match the selected original.");
	const maskDigest = "maskSha256" in recipe ? recipe.maskSha256 : undefined;
	if (
		(mask &&
			(mask.batchId !== original.batchId ||
				mask.mediaType !== "image/png" ||
				mask.sha256 !== maskDigest)) ||
		Boolean(mask) !== Boolean(maskDigest)
	)
		invalid("Select the digest-matching PNG mask from this batch.");
	return { original, mask, recipe };
}

export async function renderStudioImage(
	actor: Actor,
	input: StudioRenderRequest,
	signal: AbortSignal,
) {
	const { organizationId, assetId, action } = input;
	const { original, mask, recipe } = await validateStudioInput(actor, input);
	const executable = process.env.RESALEFLOW_IMAGE_TOOLBOX;
	if (!executable || !isAbsolute(executable))
		throw new ApiHttpError(
			503,
			"internal_error",
			"The optional image toolbox is unavailable on this host.",
		);
	if (activeRenders >= 2)
		throw new ApiHttpError(
			429,
			"rate_limited",
			"Both image render slots are busy. Try again shortly.",
		);
	activeRenders++;
	let directory: string | undefined;
	try {
		signal.throwIfAborted();
		directory = await mkdtemp(join(tmpdir(), "resaleflow-studio-"));
		const source = join(directory, "original");
		const output = join(directory, "render.png");
		const recipeFile = join(directory, "recipe.json");
		const serialized = JSON.stringify(recipe);
		await writeFile(
			source,
			await sourceBytes(
				actor,
				organizationId,
				assetId,
				original.sha256,
				signal,
			),
			{ mode: 0o600 },
		);
		await writeFile(recipeFile, serialized, { mode: 0o600 });
		const args =
			action === "mask"
				? [
						"image",
						"mask",
						source,
						"--method",
						"grabcut",
						"--rectangle",
						...input.rectangle.map(String),
						"--output",
						output,
					]
				: ["image", "edit", source, "--recipe", recipeFile, "--output", output];
		if (mask) {
			const path = join(directory, "mask.png");
			await writeFile(
				path,
				await sourceBytes(actor, organizationId, mask.id, mask.sha256, signal),
				{ mode: 0o600 },
			);
			args.push("--mask", path);
		}
		let stdout: string;
		try {
			({ stdout } = await run(executable, args, {
				cwd: directory,
				env: {
					PATH: "/usr/bin:/bin",
					LC_ALL: "C.UTF-8",
					OPENBLAS_NUM_THREADS: "1",
					OMP_NUM_THREADS: "1",
				},
				encoding: "utf8",
				timeout: 25_000,
				killSignal: "SIGKILL",
				maxBuffer: 32_768,
				signal,
			}));
		} catch (error) {
			const code =
				error instanceof Error && "code" in error ? error.code : undefined;
			if (code === 2)
				invalid(
					"The toolbox rejected the image, mask, or recipe. Check crop, geometry and input limits.",
				);
			if (code === 3 || code === "ENOENT" || code === "EACCES")
				throw new ApiHttpError(
					503,
					"internal_error",
					"The optional image toolbox could not be started.",
				);
			throw new ApiHttpError(
				503,
				"internal_error",
				"Image processing stopped before completing. Try a smaller image or simpler recipe.",
			);
		}
		const report: unknown = JSON.parse(stdout);
		const receipt =
			action === "mask"
				? (() => {
						const maskResult = maskReceipt.parse(report);
						return {
							sha256: maskResult.mask_sha256,
							bytes: maskResult.mask_bytes,
						};
					})()
				: rendererReceipt.parse(report).output;
		if (
			receipt.bytes > maxAssetBytes ||
			(await stat(output)).size !== receipt.bytes
		)
			invalid(
				"The rendered image must be 16 MiB or smaller. Reduce the output dimensions.",
			);
		const bytes = await readFile(output);
		if (hash(bytes) !== receipt.sha256)
			throw new ApiHttpError(
				503,
				"internal_error",
				"The rendered image did not match its receipt.",
			);
		if (action === "save") {
			signal.throwIfAborted();
			if (input.expectedSha256 !== receipt.sha256)
				conflict(
					"The rendered image differs from the reviewed preview. Render again before saving.",
				);
			const stem = original.name.replace(/\.[^.]+$/, "").slice(0, 150);
			return uploadAsset(
				actor,
				assetInput.parse({
					organizationId,
					batchId: original.batchId,
					originalId: original.id,
					name: `${stem}-${receipt.sha256.slice(0, 10)}.png`,
					group: original.group ?? "",
					recipe: serialized,
				}),
				new Request("http://localhost/studio-derived", {
					method: "POST",
					body: new Uint8Array(bytes),
				}),
			);
		}
		return new Response(new Uint8Array(bytes), {
			headers: {
				"Content-Type": "image/png",
				"X-Content-Type-Options": "nosniff",
				"Cross-Origin-Resource-Policy": "same-origin",
				ETag: `"${receipt.sha256}"`,
			},
		});
	} finally {
		try {
			if (directory) await rm(directory, { recursive: true, force: true });
		} finally {
			activeRenders--;
		}
	}
}
