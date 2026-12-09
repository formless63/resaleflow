import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { deliverProposal, deliveryPreview } from "./delivery.functions";

export function DeliveryPanel({
	organizationId,
	proposalId,
	revision,
}: {
	organizationId: string;
	proposalId: string;
	revision: number;
}) {
	const [confirm, setConfirm] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const data = { organizationId, proposalId, revision };
	const query = useQuery({
		queryKey: ["resaleflow-delivery", organizationId, proposalId, revision],
		queryFn: () => deliveryPreview({ data }),
		retry: false,
	});
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const expectedRemoteRevision =
			String(form.get("remoteRevision") ?? "").trim() || undefined;
		setError("");
		setBusy(true);
		try {
			const result = await deliverProposal({
				data: { ...data, expectedRemoteRevision },
			});
			if (!result.ok) setError(result.message);
			else setConfirm(false);
			await query.refetch();
		} catch {
			setError(
				"The delivery attempt could not be confirmed. Refresh the status before retrying.",
			);
		} finally {
			setBusy(false);
		}
	}
	const current = query.data?.deliveries.find(
		(record) => record.destination === query.data?.destination,
	);
	return (
		<section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
			<h3 className="font-semibold">Loxep delivery</h3>
			{query.isPending && (
				<p className="text-sm text-muted-foreground">
					Loading delivery status…
				</p>
			)}
			{query.isError && (
				<p role="alert" className="text-sm text-destructive">
					Delivery status is unavailable.
				</p>
			)}
			{query.data && !query.data.destination && (
				<p className="text-sm text-muted-foreground">
					No Loxep connection is configured for this organization. The approved
					package is available to download.
				</p>
			)}
			{query.data?.destination && (
				<p className="text-sm text-muted-foreground">
					Revision {revision} contains {query.data.files} files (
					{(query.data.bytes / 1024).toFixed(1)} KiB). Destination{" "}
					<strong className="font-medium text-foreground">
						{query.data.destination}
					</strong>
					.
				</p>
			)}
			{query.data?.deliveries.map((delivery) => (
				<div key={delivery.id} className="rounded-md border px-3 py-2 text-sm">
					<p className="capitalize">
						{delivery.status} · {delivery.attempts}{" "}
						{delivery.attempts === 1 ? "attempt" : "attempts"}
					</p>
					{delivery.outcome?.outcome === "accepted" && (
						<p className="break-all text-xs text-muted-foreground">
							Receipt {delivery.outcome.receipt.receiptId} ·{" "}
							{delivery.outcome.receipt.status.replaceAll("_", " ")}
						</p>
					)}
					{delivery.outcome?.outcome === "failed" && (
						<p className="text-xs text-muted-foreground">
							{delivery.outcome.code.replaceAll("_", " ")}
							{delivery.outcome.retryable ? " · retryable" : ""}
						</p>
					)}
				</div>
			))}
			{query.data?.canSend &&
				current?.status !== "accepted" &&
				!(
					current?.outcome?.outcome === "failed" && !current.outcome.retryable
				) &&
				(confirm ? (
					<form onSubmit={(event) => void submit(event)} className="space-y-2">
						<p className="text-sm">
							Send the approved listing and its source evidence to this
							receiver?
						</p>
						<label className="grid gap-1.5 text-sm">
							Expected Loxep draft revision (optional)
							<input
								name="remoteRevision"
								defaultValue={current?.expectedRemoteRevision ?? ""}
								readOnly={Boolean(current)}
								maxLength={160}
								className="rounded-lg border bg-background px-3 py-2 text-sm"
							/>
						</label>
						<div className="flex flex-wrap gap-2">
							<button
								type="submit"
								disabled={busy}
								className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
							>
								{busy ? "Sending…" : `Send revision ${revision}`}
							</button>
							<button
								type="button"
								disabled={busy}
								onClick={() => setConfirm(false)}
								className="rounded-lg border px-3 py-2 text-sm"
							>
								Cancel
							</button>
						</div>
					</form>
				) : (
					<button
						type="button"
						onClick={() => setConfirm(true)}
						className="rounded-lg border px-3 py-2 text-sm"
					>
						{current ? "Review retry" : "Preview delivery"}
					</button>
				))}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
		</section>
	);
}
