import {
	type GetObjectCommandOutput,
	type PutObjectCommandInput,
	S3Client,
} from "@aws-sdk/client-s3";
import {
	createStorage as createStorageClient,
	type ObjectMetadata,
	type OperationHook,
	storageOperations,
} from "@formless63/s3-storage";
import { storageConfig } from "./config.server";
import { invalid, StorageError } from "./errors.server";

export type {
	ObjectMetadata,
	OperationHook,
	StorageOperation,
} from "@formless63/s3-storage";
export { storageOperations };

function header(value: string | undefined) {
	invalid(
		value === undefined ||
			(typeof value === "string" &&
				value.length > 0 &&
				value.length <= 256 &&
				/^[\x20-\x7e]+$/.test(value)),
	);
	return value;
}
export function validateMetadata(options: ObjectMetadata = {}) {
	const metadata = options.metadata;
	if (metadata) {
		invalid(typeof metadata === "object" && !Array.isArray(metadata));
		invalid(Object.keys(metadata).length <= 16);
		let bytes = 0;
		for (const [key, value] of Object.entries(metadata)) {
			invalid(/^[a-z][a-z0-9-]{0,63}$/.test(key));
			header(value);
			bytes += Buffer.byteLength(key) + Buffer.byteLength(value);
		}
		invalid(bytes <= 2048);
	}
	return {
		ContentType: header(options.contentType),
		CacheControl: header(options.cacheControl),
		Metadata: metadata,
	};
}
function partNumber(value: number) {
	invalid(Number.isInteger(value) && value >= 1 && value <= 10000);
	return value;
}
export function validateParts(parts: { partNumber: number; etag: string }[]) {
	invalid(Array.isArray(parts) && parts.length > 0 && parts.length <= 10000);
	let previous = 0;
	return Array.from(parts).map((part) => {
		invalid(part !== null && typeof part === "object");
		const number = partNumber(part.partNumber);
		invalid(
			number > previous &&
				typeof part.etag === "string" &&
				/^(?:"[a-zA-Z0-9_-]{1,128}"|[a-zA-Z0-9_-]{1,128})$/.test(part.etag),
		);
		previous = number;
		return { PartNumber: number, ETag: part.etag };
	});
}
export function createStorage(config = storageConfig(), hook?: OperationHook) {
	const { client } = config;
	const storage = createStorageClient(
		{
			bucket: config.bucket,
			region: client.region as string,
			...(typeof client.endpoint === "string"
				? { endpoint: client.endpoint }
				: {}),
			...(typeof client.credentials === "object"
				? { credentials: client.credentials }
				: {}),
			allowInsecureHttp: true,
			forcePathStyle: client.forcePathStyle,
			prefix: config.prefix,
			presignTtlSeconds: config.ttl,
		},
		hook,
	);
	let provisioningClient: S3Client | undefined;
	return {
		...storage,
		getS3Client: () => (provisioningClient ??= new S3Client(client)),
		close() {
			storage.close();
			provisioningClient?.destroy();
		},
		async getObject(key: string, options: { signal?: AbortSignal } = {}) {
			const result = await storage.getObject(key, options);
			// The package returns the underlying Node SDK stream with its stream mixin.
			return { ...result, body: result.body as GetObjectCommandOutput["Body"] };
		},
		putObject(
			key: string,
			body: PutObjectCommandInput["Body"],
			options?: ObjectMetadata & {
				contentLength?: number;
				signal?: AbortSignal;
			},
		) {
			if (body === undefined)
				return Promise.reject(new StorageError("invalid_input"));
			if (
				typeof body === "string" ||
				body instanceof Uint8Array ||
				Symbol.asyncIterator in body
			)
				return storage.putObject(
					key,
					body as Parameters<typeof storage.putObject>[1],
					options,
				);
			return Promise.reject(new StorageError("invalid_input"));
		},
	};
}
let singleton: ReturnType<typeof createStorage> | undefined;
// Configuration/credentials/bucket access are lazy; importing never contacts storage.
export function getStorage() {
	singleton ??= createStorage();
	return singleton;
}
export function getS3Client() {
	return getStorage().getS3Client();
}
export function checkStorage() {
	return getStorage().checkStorage();
}
