import {
	IconArrowBackUp,
	IconArrowForwardUp,
	IconCamera,
	IconDownload,
	IconX,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { AssetImage } from "./asset-image";
import { requestStudio, useObjectUrl } from "./image-studio-client";
import { studioRecipeEnvelope } from "./image-studio-contracts";
import { BackgroundSave, BulkImageEdits } from "./studio-batch-saves";

export type StudioAsset = {
	id: string;
	name: string;
	sha256: string;
	mediaType: string;
	originalId: string | null;
	recipe: string;
};

type Point = [number, number];
type Rectangle = [number, number, number, number];
type Stroke = { mode: "erase" | "restore"; points: Point[]; radius: number };
const pointSchema = z.tuple([z.number(), z.number()]);
const previewRecipe = studioRecipeEnvelope.extend({
	lensK1: z.number().min(-0.18).max(0.18).optional(),
	highlightSoftening: z.number().min(0).max(0.5).optional(),
	rotation: z.number().optional(),
	straightenDegrees: z.number().optional(),
	crop: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
	perspective: z
		.tuple([pointSchema, pointSchema, pointSchema, pointSchema])
		.optional(),
	exposureFactor: z.number().optional(),
	contrastFactor: z.number().optional(),
	saturationFactor: z.number().optional(),
	whiteBalance: z.tuple([z.number(), z.number(), z.number()]).optional(),
	framing: z
		.object({
			width: z.number(),
			height: z.number(),
			padding: z.number().optional(),
			background: z.string().optional(),
			subject: z.boolean().optional(),
		})
		.optional(),
	maskCorrections: z
		.array(
			z.object({
				mode: z.enum(["erase", "restore"]),
				points: z.array(pointSchema),
				radius: z.number(),
			}),
		)
		.optional(),
	maskRefinement: z
		.object({
			threshold: z.number().optional(),
			offset: z.number().optional(),
			feather: z.number().optional(),
		})
		.optional(),
});
export type Recipe = z.infer<typeof previewRecipe>;

const control =
	"rounded-md border border-border bg-background px-2 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const button = `${control} inline-flex items-center justify-center gap-1.5 hover:bg-accent`;
const prominent = `${button} border-transparent bg-primary px-3 text-primary-foreground hover:bg-primary/85`;
const grid = "grid gap-2";
const fresh = (sourceSha256: string): Recipe => ({
	schemaVersion: 2,
	sourceSha256,
	maxDimension: 2000,
});
const nativePreview = new Set(["image/png", "image/jpeg", "image/webp"]);
const assetUrl = (org: string, id: string) =>
	`/api/v1/resaleflow/assets?${new URLSearchParams({ organizationId: org, id })}`;
const corners: NonNullable<Recipe["perspective"]> = [
	[0, 0],
	[1, 0],
	[1, 1],
	[0, 1],
];
const pack = (recipe: Recipe) => JSON.stringify(recipe);
const rounded = (value: number) => Math.round(value * 1000) / 1000;

function retainedRecipe(
	asset: StudioAsset,
	source: StudioAsset,
): Recipe | undefined {
	try {
		const recipe = previewRecipe.parse(JSON.parse(asset.recipe));
		if (recipe.sourceSha256 === source.sha256) return recipe;
	} catch {
		// A retained opaque recipe remains downloadable even if this editor cannot use it.
	}
}

export default function ImageStudio({
	org,
	batchId,
	assets,
	initialId,
	canEdit,
	onClose,
	onSaved,
}: {
	org: string;
	batchId: string;
	assets: StudioAsset[];
	initialId: string;
	canEdit: boolean;
	onClose: () => void;
	onSaved: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [selected, setSelected] = useState(initialId);
	const photos = assets.filter((asset) => asset.mediaType.startsWith("image/"));
	const current = assets.find((asset) => asset.id === selected);
	const source = assets.find(
		(asset) => asset.id === (current?.originalId ?? selected),
	);
	useEffect(() => {
		if (dialog.current && !dialog.current.open) dialog.current.showModal();
	}, []);
	return (
		<dialog
			ref={dialog}
			onClose={onClose}
			aria-labelledby="image-studio-title"
			className="fixed inset-0 m-auto max-h-[96dvh] w-[min(96vw,92rem)] overflow-hidden open:grid open:grid-rows-[auto_auto_minmax(0,1fr)] rounded-xl border border-border bg-card p-0 text-card-foreground shadow-2xl backdrop:bg-black/75"
		>
			<header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 md:px-6">
				<div className="min-w-0">
					<h2
						id="image-studio-title"
						className="flex items-center gap-2 text-xl font-semibold"
					>
						<IconCamera size={22} /> Image studio
					</h2>
					<p className="max-w-[70vw] truncate text-sm text-muted-foreground">
						{current?.name}
					</p>
				</div>
				<button
					type="button"
					className={button}
					onClick={() => dialog.current?.close()}
				>
					<IconX size={16} /> Close studio
				</button>
			</header>
			<nav
				className="flex gap-2 overflow-x-auto border-b px-4 py-2 md:px-6"
				aria-label="Batch photographs"
			>
				{photos.map((asset, index) => (
					<button
						type="button"
						key={asset.id}
						aria-pressed={selected === asset.id}
						className={`w-24 shrink-0 rounded-lg border bg-muted/45 p-1 text-xs aria-pressed:border-primary aria-pressed:bg-accent`}
						onClick={() => setSelected(asset.id)}
						onKeyDown={(event) => {
							const shortcuts: Record<string, number | undefined> = {
								ArrowLeft: Math.max(0, index - 1),
								ArrowRight: Math.min(photos.length - 1, index + 1),
								Home: 0,
								End: photos.length - 1,
							};
							const destination = shortcuts[event.key];
							if (destination === undefined) return;
							event.preventDefault();
							setSelected(photos[destination].id);
							event.currentTarget.parentElement
								?.querySelectorAll("button")
								[destination]?.focus();
						}}
						title={asset.name}
					>
						{nativePreview.has(asset.mediaType) ? (
							<AssetImage
								src={assetUrl(org, asset.id)}
								alt=""
								className="h-12 w-full object-contain"
							/>
						) : (
							<IconCamera className="mx-auto h-12" size={20} />
						)}
						<span className="block truncate">{asset.name}</span>
					</button>
				))}
			</nav>
			{source && current ? (
				<StudioEditor
					key={selected}
					org={org}
					batchId={batchId}
					source={source}
					current={current}
					assets={assets}
					canEdit={canEdit}
					onSaved={onSaved}
				/>
			) : (
				<p className="p-4">The original image is unavailable in this batch.</p>
			)}
		</dialog>
	);
}

function StudioEditor({
	org,
	batchId,
	source,
	current,
	assets,
	canEdit,
	onSaved,
}: {
	org: string;
	batchId: string;
	source: StudioAsset;
	current: StudioAsset;
	assets: StudioAsset[];
	canEdit: boolean;
	onSaved: () => void;
}) {
	const [history, setHistory] = useState(() => ({
		past: [] as Recipe[],
		recipe: retainedRecipe(current, source) ?? fresh(source.sha256),
		future: [] as Recipe[],
	}));
	const { recipe } = history;
	const [preview, setPreview] = useState<{
		blob: Blob;
		key: string;
		digest: string;
	}>();
	const [normalized, setNormalized] = useState<Blob>();
	const [decodeError, setDecodeError] = useState("");
	const [decodeAttempt, setDecodeAttempt] = useState(0);
	const [suggestedMask, setSuggestedMask] = useState<Blob>();
	const [status, setStatus] = useState("");
	const [error, setError] = useState("");
	const [mode, setMode] = useState<"side" | "wipe" | "original">("side");
	const [wipe, setWipe] = useState(50);
	const [zoom, setZoom] = useState(100);
	const [tool, setTool] = useState<"none" | "crop" | "mask" | Stroke["mode"]>(
		"none",
	);
	const [radius, setRadius] = useState(0.035);
	const [drawing, setDrawing] = useState<Point[]>([]);
	const stroke = useRef<Point[]>([]);
	const active = useRef<AbortController | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	const previewUrl = useObjectUrl(preview?.blob);
	const suggestedMaskUrl = useObjectUrl(suggestedMask);
	const normalizedUrl = useObjectUrl(normalized);
	const originalUrl = nativePreview.has(source.mediaType)
		? assetUrl(org, source.id)
		: normalizedUrl;
	const afterUrl =
		previewUrl ?? (current.originalId ? assetUrl(org, current.id) : undefined);
	const masks = assets.filter(
		(asset) => asset.id !== source.id && asset.mediaType === "image/png",
	);
	const maskId = masks.find((asset) => asset.sha256 === recipe.maskSha256)?.id;
	const key = pack(recipe);
	const previewCurrent = preview?.key === key;
	const { id: sourceId, mediaType } = source;

	useEffect(() => {
		if (nativePreview.has(mediaType)) return;
		if (decodeAttempt > 0) setDecodeError("");
		const controller = new AbortController();
		void requestStudio(
			{ action: "original", organizationId: org, assetId: sourceId },
			controller.signal,
		)
			.then((response) => response.blob())
			.then(setNormalized)
			.catch((failure: Error) => {
				if (!controller.signal.aborted) setDecodeError(failure.message);
			});
		return () => controller.abort();
	}, [org, sourceId, mediaType, decodeAttempt]);
	useEffect(() => () => active.current?.abort(), []);

	function edit(update: Partial<Recipe>) {
		setStatus("");
		setHistory((value) => ({
			recipe: { ...value.recipe, ...update, schemaVersion: 2 },
			past: [...value.past.slice(-39), value.recipe],
			future: [],
		}));
	}
	function undo(redo = false) {
		setHistory(({ past, recipe: currentRecipe, future }) => {
			if (redo && future.length)
				return {
					past: [...past, currentRecipe],
					recipe: future[0],
					future: future.slice(1),
				};
			if (!redo && past.length)
				return {
					past: past.slice(0, -1),
					recipe: past[past.length - 1],
					future: [currentRecipe, ...future],
				};
			return { past, recipe: currentRecipe, future };
		});
	}
	async function run(action: "preview" | "save") {
		if (active.current) return;
		if (key.length > 4000) {
			setError(
				"The recipe is too large. Remove some brush strokes or start from a revised mask.",
			);
			return;
		}
		if (recipe.maskSha256 && !maskId) {
			setError(
				"Add the recipe’s digest-matching PNG mask to this intake batch.",
			);
			return;
		}
		const controller = new AbortController();
		active.current = controller;
		setBusy(true);
		setError("");
		setStatus("");
		try {
			const body = { organizationId: org, assetId: source.id, recipe, maskId };
			if (action === "save") {
				if (!preview || !previewCurrent) return;
				await requestStudio(
					{ ...body, action, expectedSha256: preview.digest },
					controller.signal,
				);
				setStatus(
					"Derivative saved. It is available in the batch and leaves existing proposals untouched.",
				);
				onSaved();
				return;
			}
			const response = await requestStudio(
				{ ...body, action },
				controller.signal,
			);
			const digest = response.headers.get("ETag")?.replaceAll('"', "");
			if (!digest)
				throw new Error("The renderer did not supply an output digest.");
			setPreview({ blob: await response.blob(), key, digest });
			setMode((currentMode) =>
				currentMode === "original" ? "side" : currentMode,
			);
			setStatus(
				"Preview rendered. Review edges and product details before saving.",
			);
		} catch (failure) {
			if (!controller.signal.aborted)
				setError(
					failure instanceof Error ? failure.message : "The render failed.",
				);
		} finally {
			active.current = undefined;
			setBusy(false);
		}
	}
	async function suggestMask(rectangle: Rectangle) {
		if (active.current) return;
		const controller = new AbortController();
		active.current = controller;
		setBusy(true);
		setError("");
		setStatus("");
		setSuggestedMask(undefined);
		try {
			const response = await requestStudio(
				{
					action: "mask",
					organizationId: org,
					assetId: source.id,
					rectangle,
				},
				controller.signal,
			);
			setSuggestedMask(await response.blob());
			setStatus(
				"Mask generated. Review holes, edges and included accessories.",
			);
		} catch (failure) {
			if (!controller.signal.aborted)
				setError(
					failure instanceof Error
						? failure.message
						: "The mask could not be generated.",
				);
		} finally {
			active.current = undefined;
			setBusy(false);
		}
	}
	function saveRecipe() {
		const url = URL.createObjectURL(
			new Blob([key], { type: "application/json" }),
		);
		const link = document.createElement("a");
		link.href = url;
		link.download = `${source.name.replace(/\.[^.]+$/, "")}-recipe.json`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	function position(event: PointerEvent<HTMLDivElement>): Point {
		const bounds = event.currentTarget.getBoundingClientRect();
		return [
			rounded(
				Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
			),
			rounded(
				Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
			),
		];
	}
	function endStroke(event: PointerEvent<HTMLDivElement>) {
		if (!stroke.current.length) return;
		const point = position(event);
		const first = stroke.current[0];
		if (tool === "crop" || tool === "mask") {
			const [left, right] = [first[0], point[0]].sort((a, b) => a - b);
			const [top, bottom] = [first[1], point[1]].sort((a, b) => a - b);
			if (right - left > 0.02 && bottom - top > 0.02) {
				if (tool === "mask") void suggestMask([left, top, right, bottom]);
				else edit({ crop: [left, top, right, bottom] });
			}
		} else if (tool === "erase" || tool === "restore") {
			edit({
				maskCorrections: [
					...(recipe.maskCorrections ?? []),
					{ mode: tool, radius, points: [...stroke.current, point] },
				],
			});
		}
		stroke.current = [];
		setDrawing([]);
	}
	const crop =
		(tool === "crop" || tool === "mask") && drawing.length > 1
			? [
					Math.min(drawing[0][0], drawing[1][0]),
					Math.min(drawing[0][1], drawing[1][1]),
					Math.max(drawing[0][0], drawing[1][0]),
					Math.max(drawing[0][1], drawing[1][1]),
				]
			: recipe.crop;
	const canPaint =
		tool === "crop" ||
		tool === "mask" ||
		((tool === "erase" || tool === "restore") &&
			!recipe.crop &&
			!recipe.rotation &&
			!recipe.perspective &&
			!recipe.straightenDegrees);
	const image = (url: string, alt: string, css = "") => (
		<AssetImage
			src={url}
			alt={alt}
			className={`max-h-[55dvh] w-full object-contain ${css}`}
		/>
	);
	return (
		// Keyboard shortcuts supplement the always-visible native controls.
		// biome-ignore lint/a11y/noStaticElementInteractions: The event is delegated from native controls.
		<div
			className="min-h-0 grid gap-4 overflow-y-auto p-3 md:p-5 lg:overflow-hidden lg:grid-cols-[minmax(0,1fr)_20rem]"
			onKeyDown={(event) => {
				if (
					(event.ctrlKey || event.metaKey) &&
					event.key.toLowerCase() === "z" &&
					!(
						event.target instanceof HTMLInputElement ||
						event.target instanceof HTMLTextAreaElement
					)
				) {
					event.preventDefault();
					undo(event.shiftKey);
				}
			}}
		>
			<section className="min-w-0 space-y-3" aria-label="Photo review">
				<div className="flex flex-wrap items-center gap-2">
					{(["side", "wipe", "original"] as const).map((choice) => (
						<button
							type="button"
							key={choice}
							className={`${button} aria-pressed:bg-accent`}
							aria-pressed={mode === choice}
							onClick={() => {
								setMode(choice);
								setTool("none");
							}}
						>
							{choice === "side"
								? "Side by side"
								: choice === "wipe"
									? "Compare slider"
									: "Original"}
						</button>
					))}
					<label className="ml-auto inline-flex items-center gap-2 text-xs">
						Zoom{" "}
						<input
							type="range"
							min={100}
							max={250}
							step={25}
							value={zoom}
							onChange={(event) => setZoom(Number(event.target.value))}
						/>{" "}
						{zoom}%
					</label>
				</div>
				<div className="max-h-[62dvh] overflow-auto rounded-lg border bg-muted/60">
					<div
						className={`min-h-[16rem] items-center gap-2 p-2 ${mode === "side" && afterUrl ? "grid sm:grid-cols-2" : "grid"}`}
						style={{ width: `${zoom}%` }}
					>
						{originalUrl && mode === "original" && canPaint ? (
							<div
								className="relative mx-auto w-fit max-w-full"
								style={{ touchAction: "none" }}
								onPointerDown={(event) => {
									if (event.button !== 0 || !event.isPrimary) return;
									event.preventDefault();
									event.currentTarget.setPointerCapture(event.pointerId);
									stroke.current = [position(event)];
									setDrawing(stroke.current);
								}}
								onPointerMove={(event) => {
									if (!stroke.current.length) return;
									const point = position(event);
									stroke.current =
										tool === "crop" || tool === "mask"
											? [stroke.current[0], point]
											: [...stroke.current.slice(0, 39), point];
									setDrawing(stroke.current);
								}}
								onPointerUp={endStroke}
								onPointerCancel={() => {
									stroke.current = [];
									setDrawing([]);
								}}
							>
								<AssetImage
									src={originalUrl}
									alt="Original product photograph"
									draggable={false}
									className="block max-h-[55dvh] max-w-full select-none object-contain"
								/>
								{crop && (tool === "crop" || tool === "mask") && (
									<div
										className="pointer-events-none absolute border-2 border-white shadow-[0_0_0_1000px_rgb(0_0_0/.4)]"
										style={{
											left: `${crop[0] * 100}%`,
											top: `${crop[1] * 100}%`,
											width: `${(crop[2] - crop[0]) * 100}%`,
											height: `${(crop[3] - crop[1]) * 100}%`,
										}}
									/>
								)}
								{tool !== "crop" &&
									tool !== "mask" &&
									Array.from(
										new Map(drawing.map(([x, y]) => [`${x}-${y}`, [x, y]])),
									).map(([point, [x, y]]) => (
										<span
											key={point}
											className="pointer-events-none absolute aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/40"
											style={{
												left: `${x * 100}%`,
												top: `${y * 100}%`,
												width: `${radius * 200}%`,
											}}
										/>
									))}
							</div>
						) : originalUrl && mode === "wipe" && afterUrl ? (
							<div className="relative aspect-[4/3] max-h-[55dvh] overflow-hidden bg-muted">
								{image(
									afterUrl,
									"Edited product photograph",
									"absolute inset-0 h-full",
								)}
								<div
									className="absolute inset-0 bg-muted"
									style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }}
								>
									{image(originalUrl, "", "h-full")}
								</div>
								<div
									className="pointer-events-none absolute inset-y-0 w-0.5 bg-primary"
									style={{ left: `${wipe}%` }}
								/>
							</div>
						) : (
							<>
								<figure>
									{originalUrl ? (
										image(originalUrl, "Original product photograph")
									) : decodeError ? (
										<div className="space-y-2 p-5 text-sm">
											<p role="alert">{decodeError}</p>
											<button
												type="button"
												className={button}
												onClick={() =>
													setDecodeAttempt((attempt) => attempt + 1)
												}
											>
												Retry original preview
											</button>
										</div>
									) : (
										<p className="p-5 text-sm">Decoding original image…</p>
									)}
									<figcaption className="p-2 text-xs text-muted-foreground">
										Original
									</figcaption>
								</figure>
								{afterUrl && mode !== "original" && (
									<figure>
										{image(afterUrl, "Edited product photograph")}
										<figcaption className="p-2 text-xs text-muted-foreground">
											{preview
												? previewCurrent
													? "Current preview"
													: "Previous render"
												: "Saved derivative"}
										</figcaption>
									</figure>
								)}
							</>
						)}
					</div>
				</div>
				{mode === "wipe" && afterUrl && (
					<label className="flex items-center gap-3 text-sm">
						Comparison position{" "}
						<input
							className="grow"
							type="range"
							value={wipe}
							min={0}
							max={100}
							onChange={(event) => setWipe(Number(event.target.value))}
						/>
					</label>
				)}
				{error && (
					<p
						role="alert"
						className="rounded-md border border-destructive/40 p-2 text-sm text-destructive"
					>
						{error}
					</p>
				)}
				{status && (
					<p role="status" className="text-sm text-muted-foreground">
						{status}
					</p>
				)}
			</section>
			<aside
				className="space-y-4 lg:overflow-y-auto lg:pr-1"
				aria-label="Image recipe"
			>
				<div className="flex flex-wrap items-center gap-1.5">
					<button
						type="button"
						className={button}
						aria-label="Undo edit"
						disabled={!history.past.length}
						onClick={() => undo()}
					>
						<IconArrowBackUp size={17} />
					</button>
					<button
						type="button"
						className={button}
						aria-label="Redo edit"
						disabled={!history.future.length}
						onClick={() => undo(true)}
					>
						<IconArrowForwardUp size={17} />
					</button>
					<button type="button" className={button} onClick={saveRecipe}>
						<IconDownload size={16} /> Recipe
					</button>
					<label className={`${button} cursor-pointer focus-within:ring-2`}>
						Load recipe
						<input
							type="file"
							accept=".json,application/json"
							className="sr-only"
							onChange={async (event) => {
								const file = event.currentTarget.files?.[0];
								event.currentTarget.value = "";
								if (!file) return;
								try {
									if (file.size > 4096) throw new Error();
									const next = previewRecipe.parse(
										JSON.parse(await file.text()),
									);
									if (next.sourceSha256 !== source.sha256) throw new Error();
									setHistory((previous) => ({
										past: [...previous.past.slice(-39), previous.recipe],
										recipe: next,
										future: [],
									}));
									setError("");
								} catch {
									setError(
										"Choose a supported recipe for this exact source image.",
									);
								}
							}}
						/>
					</label>
				</div>
				<details open className="rounded-lg border p-3">
					<summary className="cursor-pointer font-medium">Geometry</summary>
					<div className="mt-3 space-y-3">
						<div className="flex flex-wrap gap-2">
							<button
								type="button"
								className={button}
								disabled={Boolean(recipe.perspective)}
								onClick={() => {
									setMode("original");
									setTool("crop");
								}}
							>
								Draw crop
							</button>
							<button
								type="button"
								className={button}
								onClick={() => edit({ crop: undefined })}
							>
								Clear crop
							</button>
							<button
								type="button"
								className={button}
								onClick={() =>
									edit({ rotation: ((recipe.rotation ?? 0) + 90) % 360 })
								}
							>
								Rotate 90°
							</button>
						</div>
						<div className="grid grid-cols-2 gap-2">
							{["Left", "Top", "Right", "Bottom"].map((field, index) => (
								<label className="grid gap-1 text-xs" key={field}>
									{field} crop
									<input
										className={control}
										type="number"
										min={0}
										max={1}
										step={0.01}
										value={(recipe.crop ?? [0, 0, 1, 1])[index]}
										onChange={(event) => {
											const values: NonNullable<Recipe["crop"]> = [
												...(recipe.crop ?? [0, 0, 1, 1]),
											];
											values[index] = Number(event.target.value);
											edit({ crop: values });
										}}
									/>
								</label>
							))}
						</div>
						<label className="grid gap-1 text-xs">
							Straighten (degrees)
							<input
								className={control}
								value={recipe.straightenDegrees ?? 0}
								type="number"
								step={0.1}
								min={-15}
								max={15}
								onChange={(event) =>
									edit({ straightenDegrees: Number(event.target.value) })
								}
							/>
						</label>
						<label className="grid gap-1 text-xs">
							Radial lens correction
							<input
								className={control}
								type="number"
								min={-0.18}
								max={0.18}
								step={0.01}
								value={recipe.lensK1 ?? 0}
								onChange={(event) =>
									edit({ lensK1: Number(event.target.value) })
								}
							/>
						</label>
						<details>
							<summary className="cursor-pointer text-sm">
								Perspective corners
							</summary>
							<div className="mt-2 grid grid-cols-2 gap-2">
								{["Top left", "Top right", "Bottom right", "Bottom left"].map(
									(label, index) => (
										<div key={label} className="grid grid-cols-2 gap-1">
											{(["X", "Y"] as const).map((axis, k) => (
												<label className="grid gap-1 text-xs" key={axis}>
													{label} {axis}
													<input
														className={`${control} min-w-0`}
														type="number"
														min={0}
														max={1}
														step={0.01}
														value={(recipe.perspective ?? corners)[index][k]}
														onChange={(event) => {
															const points = structuredClone(
																recipe.perspective ?? corners,
															);
															points[index][k] = Number(event.target.value);
															edit({ perspective: points });
														}}
													/>
												</label>
											))}
										</div>
									),
								)}
							</div>
							<button
								type="button"
								className={`${button} mt-2`}
								onClick={() => edit({ perspective: undefined })}
							>
								Clear perspective
							</button>
						</details>
					</div>
				</details>
				{canEdit && (
					<BulkImageEdits
						key={key}
						org={org}
						recipe={recipe}
						batchId={batchId}
						sourceId={source.id}
						assets={assets}
						onSaved={onSaved}
					/>
				)}
				<details open className="rounded-lg border p-3">
					<summary className="cursor-pointer font-medium">
						Color and exposure
					</summary>
					<div className={`${grid} mt-3`}>
						{(
							[
								["Exposure", "exposureFactor", 0.7, 1.3, 1],
								["Contrast", "contrastFactor", 0.75, 1.25, 1],
								["Saturation", "saturationFactor", 0.5, 1.5, 1],
								["Soften highlights", "highlightSoftening", 0, 0.5, 0],
							] as const
						).map(([label, field, min, max, initial]) => (
							<label
								key={field}
								className="grid grid-cols-[6rem_1fr_2.5rem] gap-1 text-xs"
							>
								{label}
								<input
									type="range"
									min={min}
									max={max}
									step={0.01}
									value={recipe[field] ?? initial}
									onChange={(event) =>
										edit({ [field]: Number(event.target.value) })
									}
								/>
								<output>{(recipe[field] ?? initial).toFixed(2)}</output>
							</label>
						))}
						{["Red balance", "Green balance", "Blue balance"].map(
							(label, index) => (
								<label
									key={label}
									className="grid grid-cols-[6rem_1fr_2.5rem] gap-1 text-xs"
								>
									{label}
									<input
										type="range"
										min={0.75}
										max={1.25}
										step={0.01}
										value={recipe.whiteBalance?.[index] ?? 1}
										onChange={(event) => {
											const next: [number, number, number] = [
												...(recipe.whiteBalance ?? [1, 1, 1]),
											];
											next[index] = Number(event.target.value);
											edit({ whiteBalance: next });
										}}
									/>
									<output>
										{(recipe.whiteBalance?.[index] ?? 1).toFixed(2)}
									</output>
								</label>
							),
						)}
					</div>
				</details>
				<details className="rounded-lg border p-3">
					<summary className="cursor-pointer font-medium">
						Mask and presentation
					</summary>
					<div className={`${grid} mt-3`}>
						<button
							type="button"
							className={button}
							disabled={busy}
							onClick={() => {
								setMode("original");
								setTool("mask");
							}}
						>
							Suggest mask from selection
						</button>
						{tool === "mask" && (
							<p className="text-xs text-muted-foreground">
								Draw a rectangle around the whole product. Leave a margin of
								visible background.
							</p>
						)}
						{suggestedMaskUrl && (
							<div className="space-y-1">
								<AssetImage
									src={suggestedMaskUrl}
									alt="Suggested foreground mask"
									className="max-h-28 w-full bg-muted object-contain"
								/>
								<a
									className={button}
									href={suggestedMaskUrl}
									download={`${source.name}-mask.png`}
								>
									Download suggested mask
								</a>
								<p className="text-xs text-muted-foreground">
									Upload the PNG to this batch to use it in an edit recipe.
								</p>
							</div>
						)}
						<label className="grid gap-1 text-sm">
							Batch mask
							<select
								aria-label="Batch mask"
								className={control}
								value={maskId ?? ""}
								onChange={(event) => {
									const match = masks.find(
										(asset) => asset.id === event.target.value,
									);
									edit({
										maskSha256: match?.sha256,
										maskRefinement: match ? recipe.maskRefinement : undefined,
									});
								}}
							>
								<option value="">No external mask</option>
								{masks.map((asset) => (
									<option key={asset.id} value={asset.id}>
										{asset.name}
									</option>
								))}
							</select>
						</label>
						{maskId && (
							<AssetImage
								src={assetUrl(org, maskId)}
								alt="Selected mask"
								className="max-h-28 w-full bg-muted object-contain"
							/>
						)}
						{maskId && (
							<div className="grid grid-cols-2 gap-2">
								{(
									[
										["Feather", "feather", 0, 12],
										["Expand / contract", "offset", -12, 12],
									] as const
								).map(([label, field, min, max]) => (
									<label key={field} className="grid gap-1 text-xs">
										{label}
										<input
											className={control}
											type="number"
											value={recipe.maskRefinement?.[field] ?? 0}
											min={min}
											max={max}
											onChange={(event) =>
												edit({
													maskRefinement: {
														...recipe.maskRefinement,
														[field]: Number(event.target.value),
													},
												})
											}
										/>
									</label>
								))}
							</div>
						)}
						<div className="flex flex-wrap gap-1.5">
							{(["erase", "restore"] as const).map((choice) => (
								<button
									type="button"
									key={choice}
									className={button}
									aria-pressed={tool === choice}
									disabled={Boolean(
										recipe.crop ||
											recipe.rotation ||
											recipe.perspective ||
											recipe.straightenDegrees,
									)}
									onClick={() => {
										setMode("original");
										setTool(choice);
									}}
								>
									{choice === "erase" ? "Erase brush" : "Restore brush"}
								</button>
							))}
							<button
								type="button"
								className={button}
								onClick={() => edit({ maskCorrections: undefined })}
							>
								Clear strokes
							</button>
						</div>
						<label className="grid gap-1 text-xs">
							Brush size
							<input
								type="range"
								min={0.01}
								max={0.1}
								step={0.005}
								value={radius}
								onChange={(event) => setRadius(Number(event.target.value))}
							/>
						</label>
						<label className="grid gap-1 text-sm">
							Canvas
							<select
								aria-label="Canvas"
								className={control}
								value={
									recipe.framing
										? `${recipe.framing.width}x${recipe.framing.height}`
										: ""
								}
								onChange={(event) => {
									if (!event.target.value) {
										edit({ framing: undefined });
										return;
									}
									const [width, height] = event.target.value
										.split("x")
										.map(Number);
									edit({
										framing: {
											width,
											height,
											padding: width === 640 ? 32 : 96,
											background: recipe.framing?.background ?? "#FFFFFF",
										},
										maxDimension: Math.max(width, height),
									});
								}}
							>
								<option value="">Original proportions</option>
								{recipe.framing &&
									!["640x640", "1600x1600", "1600x1200", "1200x1600"].includes(
										`${recipe.framing.width}x${recipe.framing.height}`,
									) && (
										<option
											value={`${recipe.framing.width}x${recipe.framing.height}`}
										>
											Custom recipe canvas
										</option>
									)}
								<option value="640x640">Compact square · 640 × 640</option>
								<option value="1600x1600">Square · 1600 × 1600</option>
								<option value="1600x1200">Landscape · 1600 × 1200</option>
								<option value="1200x1600">Portrait · 1200 × 1600</option>
							</select>
						</label>
						{recipe.framing && (
							<label className="flex items-center gap-2 text-xs">
								<input
									type="checkbox"
									checked={recipe.framing.subject ?? false}
									onChange={(event) => {
										if (recipe.framing)
											edit({
												framing: {
													...recipe.framing,
													subject: event.target.checked,
												},
											});
									}}
								/>{" "}
								Frame to mask edges
							</label>
						)}
						{recipe.framing && (
							<div className="flex items-center gap-2">
								<label className="flex items-center gap-1 text-xs">
									<input
										type="checkbox"
										checked={recipe.framing.background === "transparent"}
										onChange={(event) => {
											if (recipe.framing)
												edit({
													framing: {
														...recipe.framing,
														background: event.target.checked
															? "transparent"
															: "#FFFFFF",
													},
												});
										}}
									/>{" "}
									Transparent
								</label>
								{recipe.framing.background !== "transparent" && (
									<label className="flex items-center gap-1 text-xs">
										Background
										<input
											type="color"
											value={recipe.framing.background ?? "#FFFFFF"}
											onChange={(event) => {
												if (recipe.framing)
													edit({
														framing: {
															...recipe.framing,
															background: event.target.value.toUpperCase(),
														},
													});
											}}
										/>
									</label>
								)}
							</div>
						)}
					</div>
				</details>
				{canEdit && (
					<Link
						to="/app/stock-media"
						search={{ org, asset: source.id }}
						className="block text-xs text-primary hover:underline"
					>
						Register source in stock library
					</Link>
				)}
				<div className="sticky bottom-0 flex flex-wrap gap-2 border-t bg-card pt-2">
					<button
						type="button"
						className={button}
						disabled={busy}
						onClick={() => void run("preview")}
					>
						Render preview
					</button>
					{canEdit && (
						<button
							type="button"
							className={prominent}
							disabled={busy || !previewCurrent}
							onClick={() => void run("save")}
						>
							Save derivative
						</button>
					)}
					{busy && (
						<button
							type="button"
							className={button}
							onClick={() => active.current?.abort()}
						>
							Cancel render
						</button>
					)}
				</div>
				{canEdit && (
					<BackgroundSave
						org={org}
						assetId={source.id}
						recipe={recipe}
						digest={previewCurrent ? preview?.digest : undefined}
						onSaved={onSaved}
					/>
				)}
			</aside>
		</div>
	);
}
