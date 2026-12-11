import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import {
	isPrivateHost,
	parseRetryAfter,
	readBounded,
} from "@formless63/provider-http";
import { z } from "zod";

const maxArchiveBytes = 64 * 1024 * 1024 + 256 * 1024 + 32_768;
const maxReceiptBytes = 16 * 1024;
const deadlineMs = 30_000;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const remoteId = z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/);
const revisionNumber = z.number().int().min(1).max(2147483646);
const proposalUuid = z.uuid();

const receiptSchema = z.strictObject({
	receiptId: remoteId,
	status: z.enum([
		"received",
		"needs_review",
		"draft_imported",
		"revision_conflict",
		"rejected",
	]),
	idempotencyKey: digest,
	proposalId: proposalUuid,
	revision: revisionNumber,
	sha256: digest,
	remoteDraftId: remoteId.optional(),
	remoteRevision: remoteId.optional(),
});

export type LoxepReceipt = z.infer<typeof receiptSchema>;

export interface LoxepConnection {
	/** Provisioned separately by a trusted server operator. */
	origin: string;
	connectionId: string;
	token: string;
}

export interface LoxepPackage {
	/** Verified against the immutable package manifest by the caller. */
	bytes: Uint8Array;
	sha256: string;
	proposalId: string;
	revision: number;
	expectedRemoteRevision?: string;
}

type FailureCode =
	| "invalid_configuration"
	| "invalid_package"
	| "unsafe_destination"
	| "redirect_refused"
	| "receiver_conflict"
	| "receiver_unauthorized"
	| "receiver_rejected"
	| "receiver_unavailable"
	| "invalid_receipt"
	| "aborted"
	| "timeout"
	| "network"
	| "transport_error";
export type LoxepDeliveryResult =
	| {
			outcome: "accepted";
			httpStatus: 200 | 202;
			receipt: LoxepReceipt;
	  }
	| {
			outcome: "failed";
			code: FailureCode;
			retryable: boolean;
			httpStatus?: number;
			retryAfterMs?: number;
	  };

type ReceiptResponse = Parameters<typeof readBounded>[0];
type Send = (
	url: URL,
	input: {
		method: "GET" | "POST";
		headers: Record<string, string>;
		bytes: Buffer;
		signal: AbortSignal;
	},
) => Promise<ReceiptResponse>;

class UnsafeDestination extends Error {}

export function loxepIdempotencyKey(
	connectionId: string,
	proposalId: string,
	revision: number,
) {
	return createHash("sha256")
		.update(
			`resaleflow.listing-package/1\n${connectionId.toLowerCase()}\n${proposalId.toLowerCase()}\n${revision}`,
		)
		.digest("hex");
}

export function loxepReceiverUrl(connection: LoxepConnection) {
	const url = URL.parse(connection.origin);
	if (
		url?.protocol !== "https:" ||
		url.port ||
		url.username ||
		url.password ||
		url.pathname !== "/" ||
		url.search ||
		url.hash ||
		isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
		isPrivateHost(url.hostname) ||
		!proposalUuid.safeParse(connection.connectionId).success ||
		!/^[A-Za-z0-9._~+/-]{24,512}={0,2}$/.test(connection.token)
	) {
		return null;
	}
	return new URL(
		`/api/v1/hooks/resaleflow/${connection.connectionId.toLowerCase()}`,
		url,
	);
}

function failure(code: FailureCode, retryable: boolean): LoxepDeliveryResult {
	return { outcome: "failed", code, retryable };
}

function sendRequest(
	url: URL,
	input: Parameters<Send>[1],
): Promise<ReceiptResponse> {
	// Resolve and screen addresses inside the actual HTTPS request's one lookup.
	// The TLS connection uses only these checked addresses and the original hostname.
	const pinnedLookup: LookupFunction = (hostname, options, callback) => {
		void lookup(hostname, { all: true }).then(
			(addresses) => {
				if (
					!addresses.length ||
					addresses.some(({ address }) => isPrivateHost(address))
				) {
					callback(new UnsafeDestination(), options.all ? [] : "");
				} else if (options.all) {
					callback(null, addresses);
				} else {
					const address = addresses.find(
						({ family }) => !options.family || family === options.family,
					);
					if (!address) {
						callback(new UnsafeDestination(), "");
						return;
					}
					callback(null, address.address, address.family);
				}
			},
			(error: NodeJS.ErrnoException) => {
				callback(error, options.all ? [] : "");
			},
		);
	};
	return new Promise((resolve, reject) => {
		const connection = request(
			url,
			{
				agent: false,
				method: input.method,
				headers: input.headers,
				signal: input.signal,
				lookup: pinnedLookup,
				rejectUnauthorized: true,
				maxHeaderSize: 8192,
			},
			(response) => {
				const header = (name: string) => {
					const value = response.headers[name.toLowerCase()];
					return typeof value === "string" ? value : null;
				};
				const body = Readable.toWeb(response) as ReadableStream<Uint8Array>;
				resolve({
					status: response.statusCode ?? 0,
					headers: { get: header },
					body,
					text: async () => {
						throw new Error("Receiver streaming body is required.");
					},
				});
			},
		);
		connection.on("error", reject);
		connection.end(input.method === "POST" ? input.bytes : undefined);
	});
}

const transientNetworkCodes = new Set([
	"ECONNRESET",
	"ECONNREFUSED",
	"ETIMEDOUT",
	"EHOSTUNREACH",
	"ENETUNREACH",
	"EAI_AGAIN",
	"EPIPE",
	"UND_ERR_SOCKET",
]);

function transientNetwork(error: unknown) {
	if (!(error instanceof Error)) return false;
	return [error, error.cause].some(
		(candidate) =>
			candidate instanceof Error &&
			"code" in candidate &&
			typeof candidate.code === "string" &&
			transientNetworkCodes.has(candidate.code),
	);
}

/** Test fixtures inject a loopback sender. Production leaves the pinned HTTPS sender in place. */
export function createLoxepDelivery(send: Send = sendRequest) {
	return async function deliver(
		connection: LoxepConnection,
		input: LoxepPackage,
		signal?: AbortSignal,
	): Promise<LoxepDeliveryResult> {
		const endpoint = loxepReceiverUrl(connection);
		if (!endpoint) return failure("invalid_configuration", false);
		if (
			!proposalUuid.safeParse(input.proposalId).success ||
			!revisionNumber.safeParse(input.revision).success ||
			!digest.safeParse(input.sha256).success ||
			input.bytes.byteLength < 4 ||
			input.bytes.byteLength > maxArchiveBytes ||
			(input.expectedRemoteRevision !== undefined &&
				!remoteId.safeParse(input.expectedRemoteRevision).success)
		) {
			return failure("invalid_package", false);
		}
		const bytes = Buffer.from(input.bytes);
		if (
			!bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) ||
			createHash("sha256").update(bytes).digest("hex") !== input.sha256
		) {
			return failure("invalid_package", false);
		}
		const proposalId = input.proposalId.toLowerCase();
		const key = loxepIdempotencyKey(
			connection.connectionId,
			proposalId,
			input.revision,
		);
		return requestReceipt(
			send,
			endpoint,
			{
				method: "POST",
				headers: {
					authorization: `Bearer ${connection.token}`,
					accept: "application/json",
					"content-type": "application/zip",
					"content-length": String(bytes.length),
					"idempotency-key": key,
					"x-resaleflow-package-sha256": input.sha256,
					"x-resaleflow-proposal-id": proposalId,
					"x-resaleflow-proposal-revision": String(input.revision),
					...(input.expectedRemoteRevision === undefined
						? {}
						: {
								"x-loxep-expected-revision": input.expectedRemoteRevision,
							}),
				},
				bytes,
			},
			{
				idempotencyKey: key,
				proposalId,
				revision: input.revision,
				sha256: input.sha256,
			},
			signal,
		);
	};
}

type ReceiptIdentity = Pick<
	LoxepReceipt,
	"idempotencyKey" | "proposalId" | "revision" | "sha256"
>;

export function createLoxepReceiptPoll(send: Send = sendRequest) {
	return async function poll(
		connection: LoxepConnection,
		accepted: LoxepReceipt,
		signal?: AbortSignal,
	): Promise<LoxepDeliveryResult> {
		const receiver = loxepReceiverUrl(connection);
		if (!receiver) return failure("invalid_configuration", false);
		if (
			!proposalUuid.safeParse(accepted.receiptId).success ||
			accepted.idempotencyKey !==
				loxepIdempotencyKey(
					connection.connectionId,
					accepted.proposalId,
					accepted.revision,
				)
		)
			return failure("invalid_receipt", false);
		const endpoint = new URL(
			`/api/v1/resaleflow/${connection.connectionId.toLowerCase()}/receipts/${accepted.receiptId}`,
			receiver,
		);
		return requestReceipt(
			send,
			endpoint,
			{
				method: "GET",
				headers: {
					authorization: `Bearer ${connection.token}`,
					accept: "application/json",
				},
				bytes: Buffer.alloc(0),
			},
			accepted,
			signal,
		);
	};
}

async function requestReceipt(
	send: Send,
	endpoint: URL,
	request: Omit<Parameters<Send>[1], "signal">,
	expected: ReceiptIdentity & { receiptId?: string },
	signal?: AbortSignal,
): Promise<LoxepDeliveryResult> {
	if (signal?.aborted) return failure("aborted", false);
	const deadline = AbortSignal.timeout(deadlineMs);
	const attemptSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
	try {
		const response = await send(endpoint, {
			...request,
			signal: attemptSignal,
		});
		const status = response.status;
		if (status !== 200 && (request.method === "GET" || status !== 202)) {
			void response.body?.cancel().catch(() => {});
			const header = response.headers?.get("retry-after") ?? null;
			const retryAfterMs = header ? parseRetryAfter(header) : null;
			const retryable = [408, 425, 429, 500, 502, 503, 504].includes(status);
			const code =
				status >= 300 && status < 400
					? "redirect_refused"
					: status === 409
						? "receiver_conflict"
						: status === 401 || status === 403
							? "receiver_unauthorized"
							: retryable
								? "receiver_unavailable"
								: "receiver_rejected";
			return {
				outcome: "failed",
				code,
				retryable,
				httpStatus: status,
				...(retryable && retryAfterMs !== null ? { retryAfterMs } : {}),
			};
		}
		const contentType = response.headers?.get("content-type");
		if (
			contentType?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
		) {
			void response.body?.cancel().catch(() => {});
			return {
				outcome: "failed",
				code: "invalid_receipt",
				retryable: false,
				httpStatus: status,
			};
		}
		let receipt: LoxepReceipt;
		try {
			const body: unknown = JSON.parse(
				await readBounded(response, maxReceiptBytes),
			);
			receipt = receiptSchema.parse(body);
		} catch (error) {
			if (attemptSignal.aborted || transientNetwork(error)) throw error;
			return {
				outcome: "failed",
				code: "invalid_receipt",
				retryable: false,
				httpStatus: status,
			};
		}
		if (
			receipt.idempotencyKey !== expected.idempotencyKey ||
			receipt.proposalId !== expected.proposalId ||
			receipt.revision !== expected.revision ||
			receipt.sha256 !== expected.sha256 ||
			(expected.receiptId !== undefined &&
				receipt.receiptId !== expected.receiptId) ||
			(request.method === "GET" &&
				(Boolean(receipt.remoteDraftId) !== Boolean(receipt.remoteRevision) ||
					(receipt.status === "received" && Boolean(receipt.remoteDraftId)) ||
					(receipt.status === "draft_imported" && !receipt.remoteDraftId)))
		) {
			return {
				outcome: "failed",
				code: "invalid_receipt",
				retryable: false,
				httpStatus: status,
			};
		}
		return { outcome: "accepted", httpStatus: status, receipt };
	} catch (error) {
		if (signal?.aborted) return failure("aborted", false);
		if (deadline.aborted) return failure("timeout", true);
		if (error instanceof UnsafeDestination)
			return failure("unsafe_destination", false);
		if (transientNetwork(error)) return failure("network", true);
		return failure("transport_error", false);
	}
}

export const deliverLoxepPackage = createLoxepDelivery();
export const pollLoxepReceipt = createLoxepReceiptPoll();
