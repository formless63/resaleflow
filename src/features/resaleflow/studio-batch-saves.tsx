import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { AssetImage } from "./asset-image";
import { browserId } from "./browser-id";
import type { Recipe, StudioAsset } from "./image-studio";
import { requestStudio, useObjectUrl } from "./image-studio-client";
import {
	type StudioBulkStatus,
	type StudioSaveStatus,
	studioBulkLimit,
	type studioBulkSaveEntry,
	studioBulkStatus,
	studioSaveStatus,
} from "./image-studio-contracts";

const button =
	"inline-flex items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2 py-1.5 text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

type BulkResult = {
	preview?: { blob: Blob; digest: string };
	error?: string;
	saved?: boolean;
};
function bulkRecipe(recipe: Recipe, original: StudioAsset) {
	const {
		exposureFactor,
		contrastFactor,
		saturationFactor,
		whiteBalance,
		highlightSoftening,
	} = recipe;
	return {
		schemaVersion: 2 as const,
		sourceSha256: original.sha256,
		exposureFactor,
		contrastFactor,
		saturationFactor,
		whiteBalance,
		highlightSoftening,
		maxDimension: recipe.maxDimension,
		framing: recipe.framing && { ...recipe.framing, subject: false },
	};
}

export function BulkImageEdits({
	org,
	batchId,
	sourceId,
	recipe,
	assets,
	onSaved,
}: {
	org: string;
	batchId: string;
	sourceId: string;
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

	const [enabled, setEnabled] = useState(false);
	const [runId, setRunId] = useState("");
	const [lookupId, setLookupId] = useState("");
	const [run, setRun] = useState<StudioBulkStatus>();
	const [runError, setRunError] = useState("");
	const [runBusy, setRunBusy] = useState(false);
	const refresh = useRef(onSaved);
	refresh.current = onSaved;
	const submitted = useRef<{
		key: string;
		id: string;
		entries: z.infer<typeof studioBulkSaveEntry>[];
	}>(undefined);
	const storageKey = `resaleflow:studio-bulk:${org}:${batchId}`;
	const pending =
		!run ||
		run.entries.some(({ state }) =>
			["created", "retry", "active"].includes(state),
		);

	useEffect(() => {
		const controller = new AbortController();
		try {
			setRunId(sessionStorage.getItem(storageKey) ?? "");
		} catch {
			/* Storage is optional. */
		}
		void requestStudio(
			{ action: "saveOptions", organizationId: org, assetId: sourceId },
			controller.signal,
		)
			.then((response) => response.json())
			.then(({ data }) => setEnabled(data?.enabled === true))
			.catch(() => {});
		return () => controller.abort();
	}, [org, sourceId, storageKey]);

	useEffect(() => {
		if (!runId || !pending || runBusy || runError) return;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		async function update() {
			try {
				const response = await requestStudio(
					{
						action: "bulkSaveStatus",
						organizationId: org,
						batchId,
						bulkId: runId,
					},
					controller.signal,
				);
				const next = studioBulkStatus.parse((await response.json()).data);
				controller.signal.throwIfAborted();
				setRun(next);
				if (next.entries.some(({ state }) => state === "completed"))
					refresh.current();
				timer = setTimeout(update, 1800);
			} catch (error) {
				if (!controller.signal.aborted)
					setRunError(
						error instanceof Error
							? error.message
							: "Could not read bulk save status.",
					);
			}
		}
		void update();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [batchId, org, pending, runBusy, runError, runId]);

	function remember(id: string) {
		try {
			sessionStorage.setItem(storageKey, id);
		} catch {
			/* The run ID can still be copied. */
		}
		setRunId(id);
	}

	async function queueReviewed() {
		if (runBusy || (runId && pending && !runError)) return;
		const items = ready.flatMap((id) => {
			const original = originals.find((asset) => asset.id === id);
			const preview = results[id]?.preview;
			return original && preview
				? [
						{
							assetId: id,
							recipe: bulkRecipe(recipe, original),
							expectedSha256: preview.digest,
						},
					]
				: [];
		});
		if (!items.length) return;
		const key = JSON.stringify(items);
		if (submitted.current?.key !== key)
			submitted.current = {
				key,
				id: browserId(),
				entries: items.map((item) => ({ ...item, jobId: browserId() })),
			};
		const { id, entries } = submitted.current;
		setRun(undefined);
		remember(id);
		await sendRun({
			action: "queueBulkSave",
			organizationId: org,
			batchId,
			bulkId: id,
			entries,
		});
	}

	async function sendRun(input: Parameters<typeof requestStudio>[0]) {
		setRunBusy(true);
		setRunError("");
		try {
			const response = await requestStudio(input, AbortSignal.timeout(30_000));
			setRun(studioBulkStatus.parse((await response.json()).data));
			refresh.current();
		} catch (error) {
			setRunError(
				error instanceof Error ? error.message : "Could not update bulk save.",
			);
		} finally {
			setRunBusy(false);
		}
	}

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
				const input = {
					organizationId: org,
					assetId: id,
					recipe: bulkRecipe(recipe, original),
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
					Apply the current color and canvas to up to {studioBulkLimit}{" "}
					originals. Set crops, rotation and masks in the individual editor.
					Review previews before saving.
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
										(selected.length >= studioBulkLimit &&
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
						disabled={busy || runBusy || !ready.length}
						onClick={() => void process("save")}
					>
						Save {ready.length} selected previews
					</button>
					{enabled && (
						<button
							type="button"
							className={button}
							disabled={
								busy ||
								runBusy ||
								!ready.length ||
								Boolean(runId && pending && !runError)
							}
							onClick={() => void queueReviewed()}
						>
							Queue {ready.length} reviewed previews
						</button>
					)}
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
				{(enabled || runId) && (
					<section
						className="space-y-2 border-t pt-3 text-xs"
						aria-label="Background batch saves"
					>
						{runId && (
							<p>
								Run ID <code className="break-all">{runId}</code>
							</p>
						)}
						{run && (
							<ul className="space-y-1">
								{run.entries.map(({ assetId, state }) => (
									<li key={assetId}>
										{assets.find((asset) => asset.id === assetId)?.name ??
											assetId}{" "}
										· {state}
									</li>
								))}
							</ul>
						)}
						{runError && (
							<p role="alert" className="text-destructive">
								{runError}
							</p>
						)}
						{runError && runId && (
							<button
								type="button"
								className={button}
								onClick={() => {
									setRun(undefined);
									setRunError("");
								}}
							>
								Check run again
							</button>
						)}
						{enabled &&
							run?.entries.some(({ state }) => state === "failed") && (
								<button
									type="button"
									className={button}
									disabled={runBusy}
									onClick={() =>
										void sendRun({
											action: "retryBulkSave",
											organizationId: org,
											batchId,
											bulkId: runId,
										})
									}
								>
									Retry failed images
								</button>
							)}
						{enabled && (
							<form
								className="flex flex-wrap items-end gap-2"
								onSubmit={(event) => {
									event.preventDefault();
									setRun(undefined);
									setRunError("");
									remember(lookupId.trim());
								}}
							>
								<label className="grid gap-1">
									Previous run ID
									<input
										className="rounded-md border bg-background px-2 py-1"
										maxLength={36}
										pattern="[a-fA-F0-9-]{36}"
										required
										value={lookupId}
										onChange={(event) => setLookupId(event.currentTarget.value)}
									/>
								</label>
								<button type="submit" className={button} disabled={runBusy}>
									Open run
								</button>
							</form>
						)}
					</section>
				)}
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
