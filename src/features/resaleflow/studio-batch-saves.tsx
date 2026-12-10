import { useEffect, useRef, useState } from "react";
import { AssetImage } from "./asset-image";
import { browserId } from "./browser-id";
import type { Recipe, StudioAsset } from "./image-studio";
import { requestStudio, useObjectUrl } from "./image-studio-client";
import {
	type StudioSaveStatus,
	studioSaveStatus,
} from "./image-studio-contracts";

const button =
	"inline-flex items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2 py-1.5 text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

type BulkResult = {
	preview?: { blob: Blob; digest: string };
	error?: string;
	saved?: boolean;
};
const bulkLimit = 8;

export function BulkImageEdits({
	org,
	recipe,
	assets,
	onSaved,
}: {
	org: string;
	recipe: Recipe;
	assets: StudioAsset[];
	onSaved: () => void;
}) {
	const originals = assets.filter(
		(asset) => !asset.originalId && asset.mediaType.startsWith("image/"),
	);
	const [selected, setSelected] = useState<string[]>([]);
	const [results, setResults] = useState<Record<string, BulkResult>>({});
	const [busy, setBusy] = useState(false);
	const active = useRef<AbortController>(undefined);
	useEffect(() => () => active.current?.abort(), []);
	const ready = selected.filter(
		(id) => results[id]?.preview && !results[id]?.saved,
	);

	async function process(action: "preview" | "save") {
		if (active.current) return;
		const controller = new AbortController();
		active.current = controller;
		setBusy(true);
		if (action === "preview") setResults({});
		try {
			for (const id of action === "preview" ? selected : ready) {
				if (controller.signal.aborted) break;
				const original = originals.find((asset) => asset.id === id);
				if (!original) continue;
				const {
					exposureFactor,
					contrastFactor,
					saturationFactor,
					whiteBalance,
					highlightSoftening,
				} = recipe;
				const input = {
					organizationId: org,
					assetId: id,
					recipe: {
						schemaVersion: 2 as const,
						sourceSha256: original.sha256,
						exposureFactor,
						contrastFactor,
						saturationFactor,
						whiteBalance,
						highlightSoftening,
						maxDimension: recipe.maxDimension,
						framing: recipe.framing && { ...recipe.framing, subject: false },
					},
				};
				let result: BulkResult = { ...results[id], error: undefined };
				try {
					if (action === "preview") {
						result = {};
						const response = await requestStudio(
							{ ...input, action },
							controller.signal,
						);
						const digest = response.headers.get("ETag")?.replaceAll('"', "");
						if (!digest) throw new Error("The render has no output digest.");
						result.preview = { digest, blob: await response.blob() };
					} else if (result.preview) {
						await requestStudio(
							{ ...input, action, expectedSha256: result.preview.digest },
							controller.signal,
						);
						result.saved = true;
						onSaved();
					}
				} catch (error) {
					if (controller.signal.aborted) break;
					result.error =
						error instanceof Error ? error.message : "Image processing failed.";
				}
				setResults((current) => ({ ...current, [id]: result }));
			}
		} finally {
			active.current = undefined;
			setBusy(false);
		}
	}

	return (
		<details className="rounded-lg border p-3">
			<summary className="cursor-pointer font-medium">Batch edits</summary>
			<div className="mt-3 space-y-3">
				<p className="text-xs text-muted-foreground">
					Apply the current color and canvas to up to {bulkLimit} originals. Set
					crops, rotation and masks in the individual editor. Review previews
					before saving.
				</p>
				<ul
					aria-label="Batch edit originals"
					className="max-h-72 space-y-2 overflow-auto"
				>
					{originals.map((asset) => (
						<li key={asset.id} className="space-y-1">
							<label className="flex min-w-0 gap-2 text-sm">
								<input
									type="checkbox"
									checked={selected.includes(asset.id)}
									disabled={
										busy ||
										(selected.length >= bulkLimit &&
											!selected.includes(asset.id))
									}
									onChange={(event) => {
										const checked = event.currentTarget.checked;
										setSelected((current) =>
											checked
												? [...current, asset.id]
												: current.filter((id) => id !== asset.id),
										);
									}}
								/>
								<span className="truncate">{asset.name}</span>
							</label>
							<BulkPreview name={asset.name} result={results[asset.id]} />
						</li>
					))}
				</ul>
				<div className="flex flex-wrap gap-2">
					<button
						type="button"
						className={button}
						disabled={busy || !selected.length}
						onClick={() => void process("preview")}
					>
						Render batch previews
					</button>
					<button
						type="button"
						className={button}
						disabled={busy || !ready.length}
						onClick={() => void process("save")}
					>
						Save {ready.length} selected previews
					</button>
					{busy && (
						<button
							type="button"
							className={button}
							onClick={() => active.current?.abort()}
						>
							Cancel batch edits
						</button>
					)}
				</div>
			</div>
		</details>
	);
}

function BulkPreview({ name, result }: { name: string; result?: BulkResult }) {
	const url = useObjectUrl(result?.preview?.blob);
	return (
		<>
			{url && (
				<AssetImage
					src={url}
					alt={`Batch preview of ${name}`}
					className="max-h-36 max-w-full rounded bg-muted object-contain"
				/>
			)}
			{result?.error && (
				<p role="alert" className="text-xs text-destructive">
					{result.error}
				</p>
			)}
			{result?.saved && (
				<p role="status" className="text-xs">
					Derivative saved
				</p>
			)}
		</>
	);
}

export function BackgroundSave({
	org,
	assetId,
	recipe,
	digest,
	onSaved,
}: {
	org: string;
	assetId: string;
	recipe: Recipe;
	digest?: string;
	onSaved: () => void;
}) {
	const storageKey = `resaleflow:studio-job:${org}:${assetId}`;
	const [enabled, setEnabled] = useState(false);
	const [status, setStatus] = useState<StudioSaveStatus>();
	const [error, setError] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const submission = useRef<{
		digest: string;
		jobId: string;
		controller: AbortController;
	}>(undefined);
	useEffect(() => {
		const controller = new AbortController();
		void requestStudio(
			{ action: "saveOptions", organizationId: org, assetId },
			controller.signal,
		)
			.then((response) => response.json())
			.then((result) => setEnabled(result.data?.enabled === true))
			.catch(() => {});
		try {
			const jobId = sessionStorage.getItem(storageKey);
			if (jobId) setStatus({ jobId, state: "created" });
		} catch {
			// The browser may disallow persistence in private mode.
		}
		return () => controller.abort();
	}, [org, assetId, storageKey]);
	useEffect(() => () => submission.current?.controller.abort(), []);

	const pending =
		!!status && ["created", "active", "retry"].includes(status.state);
	const jobId = status?.jobId;
	useEffect(() => {
		if (!pending || !jobId || error) return;
		const controller = new AbortController();
		let checking = false;
		const timer = setInterval(() => {
			if (checking) return;
			checking = true;
			void requestStudio(
				{ action: "saveStatus", organizationId: org, assetId, jobId },
				controller.signal,
			)
				.then((response) => response.json())
				.then((result) => {
					const next = studioSaveStatus.parse(result.data);
					setStatus(next);
					if (next.state === "completed") onSaved();
				})
				.catch((failure: Error) => {
					if (!controller.signal.aborted) setError(failure.message);
				})
				.finally(() => {
					checking = false;
				});
		}, 1500);
		return () => {
			clearInterval(timer);
			controller.abort();
		};
	}, [org, assetId, jobId, pending, error, onSaved]);

	async function enqueue() {
		if (!digest || submitting || pending) return;
		const jobId =
			submission.current?.digest === digest
				? submission.current.jobId
				: browserId();
		const controller = new AbortController();
		submission.current = { digest, jobId, controller };
		setSubmitting(true);
		setError("");
		try {
			try {
				sessionStorage.setItem(storageKey, jobId);
			} catch {
				// Saving works even when session storage is unavailable.
			}
			const response = await requestStudio(
				{
					action: "queueSave",
					organizationId: org,
					assetId,
					jobId,
					recipe,
					expectedSha256: digest,
				},
				controller.signal,
			);
			const result = await response.json();
			setStatus(studioSaveStatus.parse(result.data));
			submission.current = undefined;
		} catch (failure) {
			if (!controller.signal.aborted)
				setError(
					failure instanceof Error
						? failure.message
						: "Could not queue the background save.",
				);
		} finally {
			setSubmitting(false);
		}
	}

	if (!enabled && !status) return null;
	const message =
		status &&
		{
			created: "Background save queued",
			active: "Saving reviewed derivative",
			retry: "Background save will retry",
			completed: "Background derivative saved",
			failed: "Background save failed. Review the preview before saving again.",
			cancelled: "Background save cancelled",
		}[status.state];
	return (
		<div className="flex flex-wrap items-center gap-2 p-1 text-xs">
			{enabled && (
				<button
					type="button"
					className={button}
					disabled={!digest || submitting || pending}
					onClick={() => void enqueue()}
				>
					Save in background
				</button>
			)}
			{message && <p role="status">{message}</p>}
			{error && (
				<p role="alert" className="text-destructive">
					{error}
				</p>
			)}
			{error && pending && (
				<button type="button" className={button} onClick={() => setError("")}>
					Check save status
				</button>
			)}
			{status && (!pending || error) && (
				<button
					type="button"
					className={button}
					onClick={() => {
						try {
							sessionStorage.removeItem(storageKey);
						} catch {
							// Status can still be cleared for the current editor.
						}
						setStatus(undefined);
						setError("");
					}}
				>
					Dismiss save status
				</button>
			)}
		</div>
	);
}
