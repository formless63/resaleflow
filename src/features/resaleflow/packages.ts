import { unzipSync, zipSync } from "fflate";
import {
	type ListingPackage,
	listingPackageSchema,
	maxPackageAssetBytes,
	maxPackageManifestBytes,
} from "./contracts";

const limit = maxPackageAssetBytes;
const manifestLimit = maxPackageManifestBytes;
const manifestFile = "listing-package.json";
const pathFor = (id: string) => `assets/${id}`;
const assetPath = /^assets\/[0-9a-f-]{36}$/i;

async function sha256(bytes: Uint8Array) {
	const copy = new Uint8Array(bytes);
	return Array.from(
		new Uint8Array(await crypto.subtle.digest("SHA-256", copy)),
		(value) => value.toString(16).padStart(2, "0"),
	).join("");
}
function verifyReferences(manifest: ListingPackage) {
	const ids = new Set(manifest.assets.map(({ assetId }) => assetId));
	if (ids.size !== manifest.assets.length)
		throw new Error("Duplicate asset references.");
	const required = new Set([
		...manifest.item.assetIds,
		...manifest.listing.images.map(({ assetId }) => assetId),
	]);
	const files = new Map(manifest.assets.map((entry) => [entry.assetId, entry]));
	for (const asset of manifest.assets) {
		if (!asset.originalId && !asset.recipe) continue;
		const original = asset.originalId ? files.get(asset.originalId) : null;
		if (
			!asset.recipe ||
			!original ||
			original.originalId ||
			original.assetId === asset.assetId
		) {
			throw new Error(
				"A derivative requires its retained original and edit recipe.",
			);
		}
		const recipe: unknown = JSON.parse(asset.recipe);
		if (
			!recipe ||
			typeof recipe !== "object" ||
			!("sourceSha256" in recipe) ||
			recipe.sourceSha256 !== original.sha256
		) {
			throw new Error(
				"A derivative recipe does not match its retained original.",
			);
		}
		required.add(original.assetId);
	}

	if (ids.size !== required.size || [...required].some((id) => !ids.has(id)))
		throw new Error("Manifest asset references are incomplete or unexpected.");
	const links = manifest.item.invoiceLines ?? [];
	const acquisition = manifest.acquisitionLines ?? [];
	const linked = new Map(
		links.map((link) => [
			JSON.stringify([link.reviewId, link.lineId]),
			link.quantity,
		]),
	);
	const listed = new Set<string>();
	const assetsById = new Map(
		manifest.assets.map((entry) => [entry.assetId, entry.sha256]),
	);
	if (linked.size !== links.length || acquisition.length !== links.length)
		throw new Error("Invoice line references are incomplete or duplicated.");
	for (const line of acquisition) {
		const key = JSON.stringify([line.reviewId, line.lineId]);
		if (
			listed.has(key) ||
			linked.get(key) !== line.quantity ||
			line.quantity > line.orderedQuantity ||
			!manifest.item.assetIds.includes(line.assetId) ||
			assetsById.get(line.assetId) !== line.documentHash
		) {
			throw new Error(
				"Invoice line provenance does not match the item and package media.",
			);
		}
		listed.add(key);
	}

	if (
		manifest.listing.images.some(
			(image) =>
				image.rights === "unverified" ||
				(image.kind === "stock" && !image.source),
		)
	) {
		throw new Error(
			"Manifest contains an image without verified usage rights.",
		);
	}
	if (manifest.assets.reduce((total, asset) => total + asset.bytes, 0) > limit)
		throw new Error("Package exceeds the 64 MiB uncompressed asset limit.");
}
export function validateListingManifest(raw: unknown) {
	const manifest = listingPackageSchema.parse(raw);
	verifyReferences(manifest);
	return manifest;
}
async function verifyAsset(
	asset: ListingPackage["assets"][number],
	bytes: Uint8Array | undefined,
) {
	if (
		bytes?.byteLength !== asset.bytes ||
		(await sha256(bytes)) !== asset.sha256
	)
		throw new Error(`Asset hash or size mismatch: ${asset.assetId}`);
}
export async function createListingZip(
	raw: unknown,
	fetchAsset: (asset: ListingPackage["assets"][number]) => Promise<Uint8Array>,
) {
	const manifest = validateListingManifest(raw);
	const json = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
	if (json.byteLength > manifestLimit)
		throw new Error("Manifest is too large.");
	const files: Record<string, Uint8Array> = { [manifestFile]: json };
	for (const asset of manifest.assets) {
		const bytes = await fetchAsset(asset);
		await verifyAsset(asset, bytes);
		files[pathFor(asset.assetId)] = bytes;
	}
	// Store already compressed media without extra deflate CPU or nondeterministic timestamps.
	return zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) });
}
export async function validateListingZip(bytes: Uint8Array) {
	if (bytes.byteLength > limit + manifestLimit + 32_768)
		throw new Error("ZIP is too large.");
	let unpacked = 0;
	const names = new Set<string>();
	const archive = unzipSync(bytes, {
		filter(entry) {
			const { name, size, originalSize, compression } = entry;
			if (name !== manifestFile && !assetPath.test(name))
				throw new Error("Unexpected ZIP path.");
			if (names.has(name) || names.size >= 81)
				throw new Error("Duplicate entry or too many ZIP entries.");
			const entryLimit =
				name === manifestFile ? manifestLimit : 16 * 1024 * 1024;
			if (
				compression !== 0 ||
				size !== originalSize ||
				originalSize > entryLimit
			)
				throw new Error("ZIP entry compression or size is invalid.");
			unpacked += originalSize;
			if (unpacked > limit + manifestLimit)
				throw new Error("Uncompressed package exceeds the allowed size.");
			names.add(name);
			return true;
		},
	});
	const json = archive[manifestFile];
	if (!json) throw new Error("Package manifest is missing.");
	const manifest = validateListingManifest(
		JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)),
	);
	if (names.size !== manifest.assets.length + 1)
		throw new Error("ZIP contains unreferenced files.");
	for (const asset of manifest.assets)
		await verifyAsset(asset, archive[pathFor(asset.assetId)]);
	return manifest;
}
