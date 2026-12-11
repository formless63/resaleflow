import { createHash } from "node:crypto";
import { createServer, request } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
	createLoxepDelivery,
	createLoxepReceiptPoll,
	loxepIdempotencyKey,
} from "./loxep.server";
import { createListingZip, validateListingZip } from "./packages";

const connection = {
	origin: "https://receiver.example.test",
	connectionId: "c2e3253f-9615-4a1e-8afd-6149bb7ff1bd",
	token: "synthetic-connection-secret-token",
};
const proposalId = "52417cda-3228-4a6c-a164-d0314b05152f";
const assetId = "755f4ff2-41ec-4241-9559-dd112d8d8eac";
const image = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
	"base64",
);
const imageHash = createHash("sha256").update(image).digest("hex");

async function approvedPackage(title = "Synthetic test handset", revision = 3) {
	const bytes = await createListingZip(
		{
			format: "resaleflow.listing-package/1",
			marketplace: "ebay",
			proposalId,
			revision,
			approvedAt: "2026-12-09T14:20:00Z",
			approvedBy: "synthetic-reviewer",
			itemId: "493ca49e-77aa-4cae-bf7c-78fed03c4ea2",
			itemRevision: 2,
			item: {
				title: "Synthetic test handset",
				receipt: "verified",
				quantity: 1,
				assetIds: [assetId],
			},
			listing: {
				title,
				description: "A synthetic fixture.",
				category: "Home electronics",
				condition: "Used",
				conditionEvidence: "Verified in test fixture.",
				quantity: 1,
				saleMode: "unit",
				price: "15.00",
				currency: "USD",
				images: [{ assetId, kind: "actual", rights: "operator-owned" }],
			},
			assets: [
				{
					assetId,
					name: "handset.png",
					mediaType: "image/png",
					sha256: imageHash,
					bytes: image.length,
				},
			],
		},
		async () => image,
	);
	return {
		bytes,
		sha256: createHash("sha256").update(bytes).digest("hex"),
		proposalId,
		revision,
		expectedRemoteRevision: "draft-v2",
	};
}

describe("Loxep listing-package transport", () => {
	it("delivers verified media to a loopback receiver and handles replay and conflicts", async () => {
		const accepted = new Map<
			string,
			{ digest: string; expected: unknown; receiptId: string }
		>();
		const seen: Array<{ digest: string; revision: number; expected?: string }> =
			[];
		const fixtureErrors: unknown[] = [];
		const receiver = createServer(async (req, res) => {
			try {
				expect(req.method).toBe("POST");
				expect(req.url).toBe(
					`/api/v1/hooks/resaleflow/${connection.connectionId}`,
				);
				expect(req.headers.authorization).toBe(`Bearer ${connection.token}`);
				expect(req.headers["content-type"]).toBe("application/zip");
				const chunks: Uint8Array[] = [];
				for await (const chunk of req) chunks.push(chunk);
				const body = Buffer.concat(chunks);
				const manifest = await validateListingZip(body);
				const digest = createHash("sha256").update(body).digest("hex");
				const key = loxepIdempotencyKey(
					connection.connectionId,
					manifest.proposalId,
					manifest.revision,
				);
				expect(req.headers["content-length"]).toBe(String(body.length));
				expect(req.headers["idempotency-key"]).toBe(key);
				expect(req.headers["x-resaleflow-package-sha256"]).toBe(digest);
				expect(req.headers["x-resaleflow-proposal-id"]).toBe(
					manifest.proposalId,
				);
				expect(req.headers["x-resaleflow-proposal-revision"]).toBe(
					String(manifest.revision),
				);
				expect(manifest.assets[0]).toMatchObject({
					assetId,
					sha256: imageHash,
				});
				const expected = req.headers["x-loxep-expected-revision"];
				seen.push({
					digest,
					revision: manifest.revision,
					expected: typeof expected === "string" ? expected : undefined,
				});
				const previous = accepted.get(key);
				if (
					previous &&
					(previous.digest !== digest || previous.expected !== expected)
				) {
					res.writeHead(409).end();
					return;
				}
				const record = previous ?? {
					digest,
					expected,
					receiptId: `synthetic-${accepted.size + 1}`,
				};
				accepted.set(key, record);
				if (!previous && manifest.revision === 4) {
					res.destroy();
					return;
				}
				res
					.writeHead(previous ? 200 : 202, {
						"Content-Type": "application/json",
					})
					.end(
						JSON.stringify({
							receiptId: record.receiptId,
							status: "received",
							idempotencyKey: key,
							proposalId: manifest.proposalId,
							revision: manifest.revision,
							sha256: digest,
						}),
					);
			} catch (error) {
				fixtureErrors.push(error);
				res.writeHead(500).end();
			}
		});
		await new Promise<void>((resolve, reject) => {
			receiver.once("error", reject);
			receiver.listen(0, "127.0.0.1", resolve);
		});
		try {
			const address = receiver.address();
			if (!address || typeof address === "string")
				throw new Error("Fixture address missing.");
			const deliver = createLoxepDelivery(async (url, init) => {
				expect(url.origin).toBe(connection.origin);
				return new Promise<Response>((resolve, reject) => {
					const outgoing = request(
						new URL(url.pathname, `http://127.0.0.1:${address.port}`),
						{
							method: "POST",
							agent: false,
							headers: init.headers,
							signal: init.signal,
						},
						(incoming) =>
							resolve(
								new Response(
									Readable.toWeb(incoming) as ReadableStream<Uint8Array>,
									{
										status: incoming.statusCode,
										headers: incoming.headers as Record<string, string>,
									},
								),
							),
					);
					outgoing.on("error", reject);
					outgoing.end(init.bytes);
				});
			});
			const approved = await approvedPackage();
			const first = await deliver(connection, approved);
			expect(first).toMatchObject({
				outcome: "accepted",
				httpStatus: 202,
				receipt: {
					receiptId: "synthetic-1",
					revision: 3,
					sha256: approved.sha256,
				},
			});
			expect(await deliver(connection, await approvedPackage())).toMatchObject({
				outcome: "accepted",
				httpStatus: 200,
				receipt: {
					receiptId: "synthetic-1",
					revision: 3,
					sha256: approved.sha256,
				},
			});
			expect(
				await deliver(connection, await approvedPackage("Different payload")),
			).toEqual({
				outcome: "failed",
				code: "receiver_conflict",
				httpStatus: 409,
				retryable: false,
			});
			expect(
				await deliver(connection, {
					...approved,
					expectedRemoteRevision: "changed",
				}),
			).toEqual({
				outcome: "failed",
				code: "receiver_conflict",
				httpStatus: 409,
				retryable: false,
			});
			const interrupted = await approvedPackage("Synthetic revision four", 4);
			expect(await deliver(connection, interrupted)).toEqual({
				outcome: "failed",
				code: "network",
				retryable: true,
			});
			expect(await deliver(connection, interrupted)).toMatchObject({
				outcome: "accepted",
				httpStatus: 200,
				receipt: {
					receiptId: "synthetic-2",
					revision: 4,
					sha256: interrupted.sha256,
				},
			});
			expect(accepted.size).toBe(2);
			expect(
				seen.map(({ revision, expected }) => [revision, expected]),
			).toEqual([
				[3, "draft-v2"],
				[3, "draft-v2"],
				[3, "draft-v2"],
				[3, "changed"],
				[4, "draft-v2"],
				[4, "draft-v2"],
			]);
			expect(fixtureErrors).toEqual([]);
		} finally {
			await new Promise<void>((resolve, reject) =>
				receiver.close((error) => (error ? reject(error) : resolve())),
			);
		}
	});

	it("refuses local destinations and mismatched bytes before calling the sender", async () => {
		let calls = 0;
		const deliver = createLoxepDelivery(async () => {
			calls++;
			throw new Error("Sender must stay unused.");
		});
		const approved = await approvedPackage();
		for (const origin of [
			"http://receiver.example.test",
			"https://127.1",
			"https://[::1]",
			"https://intranet.local",
			"https://receiver.example.test:444",
			"https://someone@receiver.example.test",
			"https://receiver.example.test/override",
		]) {
			expect(await deliver({ ...connection, origin }, approved)).toMatchObject({
				outcome: "failed",
				code: "invalid_configuration",
				retryable: false,
			});
		}
		expect(
			await deliver(connection, { ...approved, sha256: "0".repeat(64) }),
		).toMatchObject({
			outcome: "failed",
			code: "invalid_package",
			retryable: false,
		});
		expect(calls).toBe(0);
	});

	it("reports transient responses and rejects redirects, invalid receipts and oversized bodies", async () => {
		const approved = await approvedPackage();
		const deliverStatus = (response: Response) =>
			createLoxepDelivery(async () => response)(connection, approved);
		const statuses = [
			[503, "receiver_unavailable", true],
			[429, "receiver_unavailable", true],
			[401, "receiver_unauthorized", false],
			[307, "redirect_refused", false],
			[422, "receiver_rejected", false],
		] as const;
		for (const [status, code, retryable] of statuses) {
			expect(
				await deliverStatus(
					new Response("provider text", {
						status,
						headers: {
							"retry-after": "42",
							location: "http://127.0.0.1/unsafe",
						},
					}),
				),
			).toEqual({
				outcome: "failed",
				code,
				httpStatus: status,
				retryable,
				...(retryable ? { retryAfterMs: 42_000 } : {}),
			});
		}
		const badReceipt = {
			receiptId: "synthetic-1",
			status: "received",
			idempotencyKey: loxepIdempotencyKey(
				connection.connectionId,
				proposalId,
				approved.revision,
			),
			proposalId,
			revision: approved.revision,
			sha256: "0".repeat(64),
		};
		for (const response of [
			Response.json(badReceipt, { status: 202 }),
			new Response(JSON.stringify("x".repeat(17_000)), {
				status: 202,
				headers: { "content-type": "application/json" },
			}),
			new Response("<html>unexpected</html>", { status: 202 }),
		]) {
			expect(await deliverStatus(response)).toEqual({
				outcome: "failed",
				code: "invalid_receipt",
				httpStatus: 202,
				retryable: false,
			});
		}
	});

	it("reports an interrupted send as safe to retry with the same idempotency key", async () => {
		const approved = await approvedPackage();
		const deliver = createLoxepDelivery(async () => {
			throw Object.assign(new Error("Synthetic interrupted response"), {
				code: "ECONNRESET",
			});
		});
		expect(await deliver(connection, approved)).toEqual({
			outcome: "failed",
			code: "network",
			retryable: true,
		});
		expect(await deliver(connection, approved, AbortSignal.abort())).toEqual({
			outcome: "failed",
			code: "aborted",
			retryable: false,
		});
	});
});

describe("Loxep receipt refresh transport", () => {
	const accepted = {
		receiptId: "537d057d-875c-4a1c-9101-739ffa042617",
		status: "received" as const,
		idempotencyKey: loxepIdempotencyKey(connection.connectionId, proposalId, 3),
		proposalId,
		revision: 3,
		sha256: "a".repeat(64),
	};
	const imported = {
		...accepted,
		status: "draft_imported",
		remoteDraftId: "fixture-draft",
		remoteRevision: "2",
	};

	it("makes a bodyless bearer-authenticated GET using the configured destination", async () => {
		const poll = createLoxepReceiptPoll(async (url, request) => {
			expect(url.href).toBe(
				`${connection.origin}/api/v1/resaleflow/${connection.connectionId}/receipts/${accepted.receiptId}`,
			);
			expect(request.method).toBe("GET");
			expect(
				request.headers.authorization === `Bearer ${connection.token}`,
			).toBe(true);
			expect(request.headers["content-length"]).toBeUndefined();
			expect(request.bytes.length).toBe(0);
			return Response.json(imported);
		});
		expect(await poll(connection, accepted)).toEqual({
			outcome: "accepted",
			httpStatus: 200,
			receipt: imported,
		});
	});

	it("rejects mismatched receipt identity and malformed state", async () => {
		for (const receipt of [
			{ ...imported, receiptId: "ce06aa6e-ce95-4e9b-838f-5f169477b889" },
			{ ...imported, proposalId: "ce06aa6e-ce95-4e9b-838f-5f169477b889" },
			{ ...imported, idempotencyKey: "c".repeat(64) },
			{ ...imported, sha256: "d".repeat(64) },
			{ ...imported, revision: 4 },
			{ ...imported, status: "published" },
			{ ...imported, remoteDraftId: undefined },
			{ ...accepted, status: "draft_imported" },
			{ ...imported, unexpected: true },
		]) {
			const poll = createLoxepReceiptPoll(async () => Response.json(receipt));
			expect(await poll(connection, accepted)).toMatchObject({
				outcome: "failed",
				code: "invalid_receipt",
			});
		}
	});

	it("refuses unsafe paths, destinations and redirects and retains Retry-After", async () => {
		let calls = 0;
		const rejectDestination = createLoxepReceiptPoll(async () => {
			++calls;
			return new Response();
		});
		expect(
			await rejectDestination(
				{ ...connection, origin: "https://127.0.0.1" },
				accepted,
			),
		).toMatchObject({ code: "invalid_configuration" });
		expect(
			await rejectDestination(connection, { ...accepted, receiptId: ".." }),
		).toMatchObject({ code: "invalid_receipt" });
		expect(calls).toBe(0);
		const redirect = createLoxepReceiptPoll(
			async () =>
				new Response(null, {
					status: 307,
					headers: { location: "https://untrusted.example.test" },
				}),
		);
		expect(await redirect(connection, accepted)).toMatchObject({
			code: "redirect_refused",
		});
		const throttled = createLoxepReceiptPoll(
			async () =>
				new Response(null, {
					status: 429,
					headers: { "retry-after": "60" },
				}),
		);
		expect(await throttled(connection, accepted)).toMatchObject({
			code: "receiver_unavailable",
			retryable: true,
			retryAfterMs: 60_000,
		});
	});
});
