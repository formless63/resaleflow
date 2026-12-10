import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { browserId } from "./browser-id";
import { evidenceRead, evidenceWrite } from "./evidence.functions";
import {
	maxResearchResultBytes,
	submitInvoiceReviewInput,
} from "./evidence-contracts";

type Props = {
	organizationId: string;
	assetId?: string;
	itemId?: string;
	itemRevision?: number;
	canEdit: boolean;
};

const buttonClass =
	"min-h-8 rounded-md border px-2.5 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

const inputClass =
	"min-h-8 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

const packetList = z.object({
	items: z.array(
		z.object({ id: z.uuid(), itemRevision: z.int(), stale: z.boolean() }),
	),
});
const packetDetail = z.object({
	packet: z.object({ title: z.string().nullable() }).passthrough(),
	prompt: z.string(),
	resultSchema: z.record(z.string(), z.unknown()),
	stale: z.boolean(),
});
const resultList = z.object({
	items: z.array(
		z.object({ id: z.uuid(), resultId: z.string(), status: z.string() }),
	),
});
const resultDetail = z.object({
	result: z.unknown(),
	diagnostics: z.array(
		z.object({
			code: z.string(),
			message: z.string(),
			path: z.array(z.union([z.string(), z.number()])),
		}),
	),
});
const invoiceList = z.object({ items: z.array(z.object({ id: z.uuid() })) });
const invoiceDetail = z.object({
	review: z.object({
		document: z.object({
			documentNumber: z.string().nullable(),
			supplier: z.object({ name: z.string() }).nullable(),
			lines: z.array(
				z.object({
					id: z.string(),
					description: z.string(),
					orderedQuantity: z.number().nullable(),
				}),
			),
		}),
		subtotal: z.object({
			reported: z.string().nullable(),
			computed: z.string().nullable(),
		}),
		provisionalCosts: z
			.object({
				reconciliation: z.object({
					reportedTotal: z.string().nullable(),
					computedTotal: z.string().nullable(),
				}),
			})
			.nullable(),
		diagnostics: z.array(z.string()),
	}),
});

function downloadJson(value: unknown, filename: string) {
	const url = URL.createObjectURL(
		new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function errorMessage(error: unknown) {
	return error instanceof Error
		? error.message
		: "The evidence operation could not be completed.";
}

function JsonInput({
	label,
	value,
	change,
	report,
}: {
	label: string;
	value: string;
	change: (value: string) => void;
	report: (message: string) => void;
}) {
	return (
		<div className="grid gap-2">
			<label className="grid gap-1 text-sm">
				{label}
				<textarea
					className={inputClass}
					rows={4}
					value={value}
					maxLength={maxResearchResultBytes}
					onChange={(event) => change(event.currentTarget.value)}
					required
				/>
			</label>
			<label className="text-xs text-muted-foreground">
				Or choose a JSON file
				<input
					type="file"
					accept=".json,application/json"
					className="ml-2 max-w-full text-xs"
					onChange={async (event) => {
						const file = event.currentTarget.files?.[0];
						if (!file) return;
						if (file.size > maxResearchResultBytes) {
							report("The JSON file exceeds 512 KiB.");
							return;
						}
						try {
							change(await file.text());
							report("");
						} catch {
							report("The browser could not read the file.");
						}
					}}
				/>
			</label>
		</div>
	);
}

function ItemResearch({
	organizationId,
	itemId,
	itemRevision,
	canEdit,
}: {
	organizationId: string;
	itemId: string;
	itemRevision?: number;
	canEdit: boolean;
}) {
	const cache = useQueryClient();
	const [packetId, setPacketId] = useState("");
	const [submissionId, setSubmissionId] = useState("");
	const [json, setJson] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const prefix = ["resaleflow", organizationId, "research", itemId] as const;
	const packets = useQuery({
		queryKey: [...prefix, "packets", itemRevision],
		queryFn: async () =>
			packetList.parse(
				await evidenceRead({
					data: {
						action: "research.packets.list",
						organizationId,
						itemId,
					},
				}),
			).items,
	});
	const packet = useQuery({
		queryKey: [...prefix, "packet", packetId, itemRevision],
		queryFn: async () =>
			packetDetail.parse(
				await evidenceRead({
					data: {
						action: "research.packets.get",
						organizationId,
						id: packetId,
					},
				}),
			),
		enabled: Boolean(packetId),
	});
	const results = useQuery({
		queryKey: [...prefix, "results", packetId],
		queryFn: async () =>
			resultList.parse(
				await evidenceRead({
					data: {
						action: "research.results.list",
						organizationId,
						packetId,
					},
				}),
			).items,
		enabled: Boolean(packetId),
	});
	const submission = useQuery({
		queryKey: [...prefix, "submission", submissionId],
		queryFn: async () =>
			resultDetail.parse(
				await evidenceRead({
					data: {
						action: "research.results.get",
						organizationId,
						id: submissionId,
					},
				}),
			),
		enabled: Boolean(submissionId),
	});

	async function createPacket(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!itemRevision) return;
		setBusy(true);
		setMessage("");
		const id = browserId();
		try {
			await evidenceWrite({
				data: {
					action: "research.packets.create",
					organizationId,
					id,
					itemId,
					expectedRevision: itemRevision,
					instructions: String(
						new FormData(event.currentTarget).get("instructions") ?? "",
					),
				},
			});
			setPacketId(id);
			setSubmissionId("");
			await cache.invalidateQueries({ queryKey: prefix });
		} catch (error) {
			setMessage(errorMessage(error));
		} finally {
			setBusy(false);
		}
	}

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		setMessage("");
		const id = browserId();
		try {
			await evidenceWrite({
				data: {
					action: "research.results.submit",
					organizationId,
					id,
					packetId,
					resultJson: json,
				},
			});
			setSubmissionId(id);
			setJson("");
			await cache.invalidateQueries({ queryKey: prefix });
		} catch (error) {
			setMessage(errorMessage(error));
		} finally {
			setBusy(false);
		}
	}

	return (
		<section
			aria-label="Item research"
			className="grid gap-3 rounded-lg border bg-card p-4"
		>
			<h3 className="font-semibold">Research evidence</h3>
			{canEdit && itemRevision && (
				<form onSubmit={createPacket} className="grid gap-2">
					<label className="grid gap-1 text-sm">
						Instructions for this research
						<input
							className={inputClass}
							name="instructions"
							maxLength={8000}
							placeholder="Optional"
						/>
					</label>
					<button
						type="submit"
						className={`${buttonClass} justify-self-start`}
						disabled={busy}
					>
						Create research packet
					</button>
				</form>
			)}
			{packets.isPending && (
				<p className="text-sm text-muted-foreground">
					Loading research packets…
				</p>
			)}
			{packets.data?.length === 0 && (
				<p className="text-sm text-muted-foreground">
					No research packets for this item.
				</p>
			)}
			{Boolean(packets.data?.length) && (
				<label className="grid gap-1 text-sm">
					Research packet
					<select
						className={inputClass}
						value={packetId}
						onChange={(event) => {
							setPacketId(event.currentTarget.value);
							setSubmissionId("");
							setMessage("");
						}}
					>
						<option value="">Select a packet</option>
						{packets.data?.map((row) => (
							<option key={row.id} value={row.id}>
								Revision {row.itemRevision}
								{row.stale ? " · older revision" : ""} · {row.id.slice(0, 8)}
							</option>
						))}
					</select>
				</label>
			)}
			{packet.data && (
				<div className="grid gap-3">
					{packet.data.stale && (
						<p className="text-sm text-muted-foreground">
							This packet describes an older item revision.
						</p>
					)}
					<button
						type="button"
						className={`${buttonClass} justify-self-start`}
						onClick={() =>
							downloadJson(packet.data, `research-${packetId}.json`)
						}
					>
						Download packet, prompt and schema
					</button>
					{canEdit && (
						<form onSubmit={submit} className="grid gap-2">
							<JsonInput
								label="Research result JSON"
								value={json}
								change={setJson}
								report={setMessage}
							/>
							<button
								type="submit"
								className={`${buttonClass} justify-self-start`}
								disabled={busy}
							>
								Submit research evidence
							</button>
						</form>
					)}
				</div>
			)}
			{Boolean(results.data?.length) && (
				<label className="grid gap-1 text-sm">
					Retained submission
					<select
						className={inputClass}
						value={submissionId}
						onChange={(event) => setSubmissionId(event.currentTarget.value)}
					>
						<option value="">Select a submission</option>
						{results.data?.map((row) => (
							<option key={row.id} value={row.id}>
								{row.resultId} · {row.status}
							</option>
						))}
					</select>
				</label>
			)}
			{submission.data && (
				<div className="grid gap-2 text-sm">
					{submission.data.diagnostics.length > 0 && (
						<ul className="list-inside list-disc">
							{submission.data.diagnostics
								.slice(0, 8)
								.map(({ code, message, path }) => (
									<li key={JSON.stringify([code, path, message])}>{message}</li>
								))}
						</ul>
					)}
					<details>
						<summary className="cursor-pointer">
							View normalized research
						</summary>
						<pre className="mt-2 max-h-64 overflow-auto rounded-md border bg-background p-2 text-xs">
							{JSON.stringify(submission.data.result, null, 2)}
						</pre>
					</details>
				</div>
			)}
			{(message ||
				packets.error ||
				packet.error ||
				results.error ||
				submission.error) && (
				<p role="alert" className="text-sm text-destructive">
					{message ||
						errorMessage(
							packets.error ??
								packet.error ??
								results.error ??
								submission.error,
						)}
				</p>
			)}
		</section>
	);
}

function AssetInvoices({
	organizationId,
	assetId,
	canEdit,
}: {
	organizationId: string;
	assetId: string;
	canEdit: boolean;
}) {
	const cache = useQueryClient();
	const [reviewId, setReviewId] = useState("");
	const [json, setJson] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const prefix = ["resaleflow", organizationId, "invoices", assetId] as const;
	const list = useQuery({
		queryKey: prefix,
		queryFn: async () =>
			invoiceList.parse(
				await evidenceRead({
					data: {
						action: "invoices.list",
						organizationId,
						assetId,
					},
				}),
			).items,
	});
	const details = useQuery({
		queryKey: [...prefix, reviewId],
		queryFn: async () =>
			invoiceDetail.parse(
				await evidenceRead({
					data: {
						action: "invoices.get",
						organizationId,
						id: reviewId,
					},
				}),
			).review,
		enabled: Boolean(reviewId),
	});

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		setMessage("");
		const id = browserId();
		try {
			const input = submitInvoiceReviewInput.shape.document.parse(
				JSON.parse(json),
			);
			if (input?.source?.assetId !== assetId) {
				setMessage("The review must reference the selected source asset.");
				return;
			}
			await evidenceWrite({
				data: {
					action: "invoices.submit",
					organizationId,
					id,
					document: input,
				},
			});
			setReviewId(id);
			setJson("");
			await cache.invalidateQueries({ queryKey: prefix });
		} catch (error) {
			setMessage(errorMessage(error));
		} finally {
			setBusy(false);
		}
	}

	const review = details.data;
	return (
		<section
			aria-label="Invoice evidence"
			className="grid gap-3 rounded-lg border bg-card p-4"
		>
			<h3 className="font-semibold">Invoice review</h3>
			{canEdit && (
				<form onSubmit={submit} className="grid gap-2">
					<p className="text-sm text-muted-foreground">
						Submit normalized review JSON tied to source asset{" "}
						<code>{assetId}</code>.
					</p>
					<JsonInput
						label="Invoice review JSON"
						value={json}
						change={setJson}
						report={setMessage}
					/>
					<button
						type="submit"
						className={`${buttonClass} justify-self-start`}
						disabled={busy}
					>
						Submit invoice review
					</button>
				</form>
			)}
			{list.isPending && (
				<p className="text-sm text-muted-foreground">
					Loading invoice reviews…
				</p>
			)}
			{list.data?.length === 0 && (
				<p className="text-sm text-muted-foreground">
					No invoice reviews for this source.
				</p>
			)}
			{Boolean(list.data?.length) && (
				<label className="grid gap-1 text-sm">
					Retained invoice review
					<select
						className={inputClass}
						value={reviewId}
						onChange={(event) => setReviewId(event.currentTarget.value)}
					>
						<option value="">Select a review</option>
						{list.data?.map((row) => (
							<option key={row.id} value={row.id}>
								{row.id.slice(0, 8)}
							</option>
						))}
					</select>
				</label>
			)}
			{review && (
				<div className="grid gap-2 text-sm">
					<p className="font-medium">
						{review.document.supplier?.name ?? "Supplier unknown"} ·{" "}
						{review.document.documentNumber ?? "Document number unknown"}
					</p>
					<p className="text-muted-foreground">Receipt unverified</p>
					<p className="break-all text-xs text-muted-foreground">
						Review ID <code>{reviewId}</code>
					</p>
					<dl className="grid grid-cols-2 gap-2 tabular-nums">
						<div>
							<dt>Reported total</dt>
							<dd>
								{review.provisionalCosts?.reconciliation.reportedTotal ??
									"Unknown"}
							</dd>
						</div>
						<div>
							<dt>Computed total</dt>
							<dd>
								{review.provisionalCosts?.reconciliation.computedTotal ??
									"Unknown"}
							</dd>
						</div>
					</dl>
					<ul className="divide-y rounded-md border">
						{review.document.lines.map((line) => (
							<li
								key={line.id}
								className="flex justify-between gap-2 px-2 py-1"
							>
								<span>
									{line.description}{" "}
									<code className="text-xs text-muted-foreground">
										{line.id}
									</code>
								</span>
								<span>
									{line.orderedQuantity === null
										? "Unknown"
										: `${line.orderedQuantity} ordered`}
								</span>
							</li>
						))}
					</ul>
					{review.diagnostics.length > 0 && (
						<p className="text-muted-foreground">
							{review.diagnostics
								.map((code) => code.replaceAll("_", " "))
								.join(" · ")}
						</p>
					)}
				</div>
			)}
			{(message || list.error || details.error) && (
				<p role="alert" className="text-sm text-destructive">
					{message || errorMessage(list.error ?? details.error)}
				</p>
			)}
		</section>
	);
}

export function EvidencePanel({
	organizationId,
	assetId,
	itemId,
	itemRevision,
	canEdit,
}: Props) {
	return (
		<>
			{itemId && (
				<ItemResearch
					key={`${organizationId}:${itemId}`}
					organizationId={organizationId}
					itemId={itemId}
					itemRevision={itemRevision}
					canEdit={canEdit}
				/>
			)}
			{assetId && (
				<AssetInvoices
					key={`${organizationId}:${assetId}`}
					organizationId={organizationId}
					assetId={assetId}
					canEdit={canEdit}
				/>
			)}
		</>
	);
}
