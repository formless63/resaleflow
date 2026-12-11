import {
	IconArrowDown,
	IconArrowLeft,
	IconArrowRight,
	IconCamera,
	IconClipboardList,
	IconDownload,
	IconFile,
	IconInbox,
	IconPackage,
	IconPlus,
	IconTag,
	IconUpload,
	IconX,
} from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
	type FormEvent,
	lazy,
	type ReactNode,
	Suspense,
	useRef,
	useState,
} from "react";
import { AssetImage } from "./asset-image";
import { browserId } from "./browser-id";
import {
	itemInput,
	type ProposalInput,
	proposalInput,
	type ReadCommand,
	type WriteCommand,
} from "./contracts";
import { DeliveryPanel } from "./delivery-panel";
import { DocumentSourceReview } from "./document-source-review";
import { EvidencePanel } from "./evidence-panel";
import { PricingPanel } from "./pricing-panel";
import {
	type getWorkspaces,
	workbenchRead,
	workbenchWrite,
} from "./workbench.functions";

type Workspace = Awaited<ReturnType<typeof getWorkspaces>>[number];
type Data = Awaited<ReturnType<typeof workbenchRead>>;
type InboxDetail = Extract<Data, { batch: unknown }>;
type RequestDetail = Extract<Data, { request: unknown }>;
type ProposalDetail = Extract<Data, { proposal: unknown }>;
type Asset = Omit<InboxDetail["assets"][number], "uploadGroup">;
type Item = ProposalDetail["item"];
type View = "inbox" | "items" | "requests" | "proposals";
const fields =
	"w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";
const card = "rounded-xl border bg-card p-4 sm:p-5";
const primary =
	"inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const secondary =
	"inline-flex items-center justify-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50";
const labelStyle = "grid gap-1.5 text-sm font-medium";
const titles = {
	inbox: {
		title: "Inbox",
		hint: "Collect photos, acquisition documents, links and instructions.",
		one: "intake batch",
		new: "New batch",
		icon: IconInbox,
	},
	items: {
		title: "Working items",
		hint: "Record identity, physical observations and supporting files.",
		one: "working item",
		new: "New item",
		icon: IconPackage,
	},
	requests: {
		title: "Requests",
		hint: "Assign work, review submissions and leave revision instructions.",
		one: "request",
		new: "New request",
		icon: IconClipboardList,
	},
	proposals: {
		title: "Proposals",
		hint: "Prepare listings, review evidence and approve exact revisions.",
		one: "proposal",
		new: "New proposal",
		icon: IconTag,
	},
} satisfies Record<
	View,
	{
		title: string;
		hint: string;
		one: string;
		new: string;
		icon: typeof IconInbox;
	}
>;

function assetUrl(organizationId: string, id: string, download = false) {
	const query = new URLSearchParams({ organizationId, id });
	if (download) query.set("download", "1");
	return `/api/v1/resaleflow/assets?${query}`;
}
const formatDate = (value: Date) =>
	new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
		new Date(value),
	);
const lines = (value: string) =>
	value
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
const string = (form: FormData, name: string) =>
	String(form.get(name) ?? "").trim();
function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: Each field wraps its native input control.
		<label className={labelStyle}>
			{label}
			{children}
		</label>
	);
}
function ErrorNotice({ children }: { children: ReactNode }) {
	return (
		<p
			role="alert"
			className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
		>
			{children}
		</p>
	);
}
function Status({ children }: { children: ReactNode }) {
	return (
		<span className="inline-flex shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium capitalize text-muted-foreground">
			{children}
		</span>
	);
}
function Empty({ view }: { view: View }) {
	const { icon: Icon, one } = titles[view];
	return (
		<div className="grid min-h-44 place-content-center gap-2 text-center text-muted-foreground">
			<Icon className="mx-auto" size={27} />
			<p className="text-sm">
				No {one === "intake batch" ? "intake batches" : `${one}s`} yet.
			</p>
		</div>
	);
}

export function Workbench({
	view,
	workspace,
	workspaces,
	selected,
	select,
	selectWorkspace,
}: {
	view: View;
	workspace?: Workspace;
	workspaces: Workspace[];
	selected?: string;
	select: (id?: string) => void;
	selectWorkspace: (id: string) => void;
}) {
	const queryClient = useQueryClient();
	const [creating, setCreating] = useState(false);
	const [cursorStack, setCursorStack] = useState<string[]>([]);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const org = workspace?.id ?? "";
	const before = cursorStack.at(-1);
	const list = useQuery({
		queryKey: ["rf", org, view, "list", before],
		enabled: Boolean(org),
		queryFn: async () => {
			const command: ReadCommand =
				view === "requests"
					? {
							organizationId: org,
							action: "requests.list",
							status: "all",
							before,
						}
					: { organizationId: org, action: `${view}.list`, before };
			const data = await workbenchRead({ data: command });
			if (!("items" in data)) throw new Error("Unavailable");
			return data;
		},
	});
	const detail = useQuery({
		queryKey: ["rf", org, view, "detail", selected],
		enabled: Boolean(org && selected),
		queryFn: () => {
			if (!selected) throw new Error("Unavailable");
			return workbenchRead({
				data: { organizationId: org, action: `${view}.inspect`, id: selected },
			});
		},
	});
	const items = useQuery({
		queryKey: ["rf", org, "all-items"],
		enabled: Boolean(org && view === "proposals" && creating),
		queryFn: async () => {
			const result = await workbenchRead({
				data: { organizationId: org, action: "items.list" },
			});
			return "items" in result
				? result.items.filter(
						(value): value is Item =>
							"data" in value && "receipt" in value.data,
					)
				: [];
		},
	});
	const itemDetail =
		detail.data && "workingItem" in detail.data && detail.data.workingItem
			? detail.data
			: null;
	const selectedItem = itemDetail?.workingItem;
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["rf", org] });
	async function save(build: () => WriteCommand) {
		setError("");
		setNotice("");
		setBusy(true);
		try {
			const command = build();
			const result = await workbenchWrite({ data: command });
			if (!result.ok) {
				setError(result.message);
				return;
			}
			setNotice("Saved.");
			await refresh();
			return result.data.id;
		} catch (cause) {
			setError(
				cause instanceof Error && cause.name === "ZodError"
					? "Review the form values and try again."
					: "The workbench could not save the change.",
			);
		} finally {
			setBusy(false);
		}
	}
	const info = titles[view];
	return (
		<div className="space-y-5">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
						{info.title}
					</h1>
					<p className="mt-1.5 text-sm text-muted-foreground">{info.hint}</p>
				</div>
				{workspace && (
					<div className="flex flex-wrap items-end gap-2.5">
						<label className="grid gap-1 text-xs font-medium text-muted-foreground">
							Organization
							<select
								className={fields}
								value={org}
								onChange={(event) => selectWorkspace(event.target.value)}
							>
								{workspaces.map((entry) => (
									<option key={entry.id} value={entry.id}>
										{entry.name}
									</option>
								))}
							</select>
						</label>
						{workspace.canEdit && (
							<button
								type="button"
								className={primary}
								onClick={() => {
									setCreating(true);
									setError("");
									setNotice("");
								}}
							>
								<IconPlus size={17} /> {info.new}
							</button>
						)}
					</div>
				)}
			</div>
			{!workspace ? (
				<section className={`${card} max-w-xl space-y-4`}>
					<h2 className="font-semibold">Choose a workbench organization</h2>
					<p className="text-sm text-muted-foreground">
						Create an organization for your merchandise intake, or accept an
						invitation from your team.
					</p>
					<Link
						to="/app/organizations"
						search={{ invitation: undefined }}
						className={primary}
					>
						Manage organizations <IconArrowRight size={16} />
					</Link>
				</section>
			) : (
				<>
					{error && <ErrorNotice>{error}</ErrorNotice>}
					{notice && (
						<p role="status" className="text-sm text-muted-foreground">
							{notice}
						</p>
					)}
					<div className="grid items-start gap-4 lg:grid-cols-[minmax(245px,0.75fr)_minmax(0,1.6fr)]">
						<section
							className="min-w-0 overflow-hidden rounded-xl border bg-card"
							aria-label={`${info.title} list`}
						>
							<div className="flex items-center justify-between border-b bg-background/45 px-4 py-3">
								<h2 className="text-sm font-semibold">{info.title}</h2>
								{list.data && (
									<span className="text-xs text-muted-foreground">
										{list.data.items.length} shown
									</span>
								)}
							</div>
							{list.isPending && (
								<div className="p-5 text-sm text-muted-foreground">
									Loading…
								</div>
							)}
							{list.isError && (
								<div className="p-3">
									<ErrorNotice>Records could not be loaded.</ErrorNotice>
								</div>
							)}
							{list.data?.items.length === 0 && <Empty view={view} />}
							<ul className="divide-y">
								{list.data?.items.map((entry) => {
									const title =
										"title" in entry
											? entry.title
											: "data" in entry
												? entry.data.title
												: entry.input.title;
									const status =
										"state" in entry
											? entry.state
											: "data" in entry && "receipt" in entry.data
												? entry.data.receipt
												: null;
									return (
										<li key={entry.id}>
											<button
												type="button"
												aria-current={
													selected === entry.id ? "true" : undefined
												}
												className={`flex w-full min-w-0 items-center justify-between gap-2 px-4 py-3 text-left hover:bg-accent/75 ${selected === entry.id && !creating ? "bg-accent text-accent-foreground hover:bg-accent" : ""}`}
												onClick={() => {
													setCreating(false);
													setError("");
													setNotice("");
													select(entry.id);
												}}
											>
												<span className="min-w-0">
													<span className="block truncate text-sm font-semibold">
														{title}
													</span>
													<span className="text-xs text-muted-foreground">
														{formatDate(entry.createdAt)}
													</span>
												</span>
												{status && <Status>{status}</Status>}
											</button>
										</li>
									);
								})}
							</ul>
							{(before || list.data?.nextCursor) && (
								<div className="flex justify-between gap-2 border-t p-3">
									{before && (
										<button
											type="button"
											className={secondary}
											onClick={() =>
												setCursorStack((stack) => stack.slice(0, -1))
											}
										>
											<IconArrowLeft size={14} /> Previous
										</button>
									)}
									{list.data?.nextCursor && (
										<button
											type="button"
											className={secondary}
											onClick={() => {
												const next = list.data?.nextCursor;
												if (next) setCursorStack((stack) => [...stack, next]);
											}}
										>
											Next <IconArrowRight size={14} />
										</button>
									)}
								</div>
							)}
						</section>
						<div className="min-w-0 space-y-4">
							{creating ? (
								<section className={card}>
									<div className="mb-4 flex justify-between">
										<h2 className="text-lg font-semibold">{info.new}</h2>
										<button
											type="button"
											aria-label="Close form"
											className={secondary}
											onClick={() => setCreating(false)}
										>
											<IconX size={15} />
										</button>
									</div>
									{view === "inbox" && (
										<BatchForm
											org={org}
											save={save}
											done={(id) => {
												setCreating(false);
												select(id);
											}}
											busy={busy}
										/>
									)}
									{view === "items" && (
										<ItemForm
											org={org}
											save={save}
											done={(id) => {
												setCreating(false);
												select(id);
											}}
											busy={busy}
										/>
									)}
									{view === "requests" && (
										<RequestForm
											org={org}
											save={save}
											done={(id) => {
												setCreating(false);
												select(id);
											}}
											busy={busy}
										/>
									)}
									{view === "proposals" && (
										<ProposalForm
											org={org}
											items={items.data ?? []}
											save={save}
											done={(id) => {
												setCreating(false);
												select(id);
											}}
											busy={busy}
										/>
									)}
								</section>
							) : (
								<>
									{selected && detail.isLoading && (
										<p className={card}>Loading details…</p>
									)}
									{selected && detail.isError && (
										<ErrorNotice>Could not load the record.</ErrorNotice>
									)}
									{!selected && (
										<div
											className={`${card} py-12 text-center text-sm text-muted-foreground`}
										>
											Select {view === "inbox" ? "an" : "a"} {info.one} to
											inspect it.
										</div>
									)}
									{selected &&
										detail.data &&
										"batch" in detail.data &&
										detail.data.batch && (
											<BatchDetail
												key={selected}
												org={org}
												canEdit={workspace.canEdit}
												data={detail.data}
												refresh={refresh}
												save={save}
												writeBusy={busy}
											/>
										)}
									{selected &&
										detail.data &&
										"request" in detail.data &&
										detail.data.request && (
											<RequestPanel
												key={`${selected}:${detail.data.request.revision}`}
												org={org}
												canEdit={workspace.canEdit}
												data={detail.data}
												save={save}
												busy={busy}
											/>
										)}
									{selected && selectedItem && (
										<section className={card}>
											<h2 className="mb-4 text-lg font-semibold">
												{selectedItem.data.title}
											</h2>
											{workspace.canEdit ? (
												<ItemForm
													key={`${selected}:${selectedItem.revision}`}
													org={org}
													item={selectedItem}
													save={save}
													done={() => {}}
													busy={busy}
												/>
											) : (
												<p className="whitespace-pre-wrap text-sm">
													{selectedItem.data.observations ||
														"No observations recorded."}
												</p>
											)}
										</section>
									)}
									{itemDetail && itemDetail.sources.length > 0 && (
										<section className={card}>
											<h3 className="mb-3 font-semibold">
												Linked source files
											</h3>
											<div className="grid grid-cols-[repeat(auto-fill,minmax(105px,1fr))] gap-2">
												{itemDetail.sources.map((asset) => (
													<AssetTile key={asset.id} org={org} asset={asset} />
												))}
											</div>
										</section>
									)}
									{selectedItem && (
										<EvidencePanel
											organizationId={org}
											itemId={selectedItem.id}
											itemRevision={selectedItem.revision}
											canEdit={workspace.canEdit}
										/>
									)}
									{selected &&
										detail.data &&
										"proposal" in detail.data &&
										detail.data.proposal && (
											<ProposalPanel
												key={`${selected}:${detail.data.proposal.revision}:${detail.data.proposal.state}`}
												org={org}
												canEdit={workspace.canEdit}
												data={detail.data}
												save={save}
												busy={busy}
											/>
										)}
								</>
							)}
						</div>
					</div>
				</>
			)}
		</div>
	);
}

type FormProps = {
	org: string;
	busy: boolean;
	save: (build: () => WriteCommand) => Promise<string | undefined>;
	done: (id: string) => void;
};
function WorkingFiles({
	onFiles,
	busy,
}: {
	onFiles: (files: FileList) => void;
	busy: boolean;
}) {
	return (
		<div className="rounded-xl border border-dashed bg-muted/35 p-5 text-center">
			<IconUpload className="mx-auto mb-2 text-primary" size={24} />
			<p className="text-sm font-semibold">Drop files here</p>
			<div className="mt-3 flex flex-wrap justify-center gap-2">
				<label className={secondary}>
					Choose files{" "}
					<input
						type="file"
						aria-label="Choose files"
						className="sr-only"
						multiple
						disabled={busy}
						onChange={(e) => {
							if (e.target.files) onFiles(e.target.files);
							e.target.value = "";
						}}
					/>
				</label>
				<label className={`${secondary} sm:hidden`}>
					Take photo
					<input
						type="file"
						accept="image/*"
						capture="environment"
						aria-label="Take photo"
						className="sr-only"
						disabled={busy}
						onChange={(event) => {
							if (event.target.files) onFiles(event.target.files);
							event.target.value = "";
						}}
					/>
				</label>
				<label className={secondary}>
					Choose folder{" "}
					<input
						type="file"
						aria-label="Choose folder"
						className="sr-only"
						ref={(element) => {
							element?.setAttribute("webkitdirectory", "");
						}}
						multiple
						disabled={busy}
						onChange={(e) => {
							if (e.target.files) onFiles(e.target.files);
							e.target.value = "";
						}}
					/>
				</label>
			</div>
		</div>
	);
}
type UploadEntry = { key: string; file: File; group: string };
function uploadEntries(files: FileList, group: string): UploadEntry[] {
	return Array.from(files).map((file) => ({
		key: browserId(),
		file,
		group:
			group ||
			file.webkitRelativePath.split("/").slice(0, -1).join("/").slice(0, 120),
	}));
}
async function uploadAll(org: string, batchId: string, files: UploadEntry[]) {
	const failures: UploadEntry[] = [];
	const messages: string[] = [];
	let duplicates = 0;
	for (const entry of files) {
		const query = new URLSearchParams({
			organizationId: org,
			batchId,
			group: entry.group,
			name: entry.file.name,
		});
		try {
			const response = await fetch(`/api/v1/resaleflow/assets?${query}`, {
				method: "POST",
				body: entry.file,
				signal: AbortSignal.timeout(45_000),
			});
			const result = await response.json();
			if (!response.ok)
				throw new Error(result.error?.message ?? "Upload failed.");
			if (result.data.duplicate) duplicates += 1;
		} catch (error) {
			failures.push(entry);
			messages.push(
				`${entry.file.name} — ${error instanceof Error ? error.message : "Upload failed."}`,
			);
		}
	}
	return { failures, messages, duplicates };
}
function UploadList({
	files,
	remove,
}: {
	files: UploadEntry[];
	remove: (key: string) => void;
}) {
	if (!files.length) return null;
	return (
		<ul className="max-h-36 divide-y overflow-auto rounded-lg border bg-background">
			{files.map(({ key, file, group }) => (
				<li
					className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
					key={key}
				>
					<span className="truncate">
						{file.name}{" "}
						{group && <span className="text-muted-foreground">· {group}</span>}
					</span>
					<button
						type="button"
						aria-label={`Remove ${file.name}`}
						onClick={() => remove(key)}
					>
						<IconX size={16} />
					</button>
				</li>
			))}
		</ul>
	);
}
function BatchForm({ org, busy, save, done }: FormProps) {
	const [files, setFiles] = useState<UploadEntry[]>([]);
	const [group, setGroup] = useState("");
	const [progress, setProgress] = useState("");
	const [messages, setMessages] = useState<string[]>([]);
	const [uploading, setUploading] = useState(false);
	const batchId = useRef<string | undefined>(undefined);
	const add = (incoming: FileList) => {
		const added = uploadEntries(incoming, group);
		setFiles((current) => [...current, ...added].slice(0, 240));
	};
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const id =
			batchId.current ??
			(await save(() => ({
				action: "inbox.create",
				organizationId: org,
				id: browserId(),
				batch: {
					title:
						string(form, "title") ||
						files[0]?.file.name.slice(0, 120) ||
						"Untitled intake",
					instructions: string(form, "instructions"),
					urls: lines(string(form, "urls")),
				},
			})));
		if (!id) return;
		batchId.current = id;
		if (!files.length) {
			done(id);
			return;
		}
		setUploading(true);
		setProgress(`Uploading ${files.length} files…`);
		const result = await uploadAll(org, id, files);
		setUploading(false);
		setProgress("");
		setMessages(result.messages);
		setFiles(result.failures);
		if (!result.failures.length) done(id);
	}
	return (
		<form
			className="space-y-4"
			onSubmit={(event) => void submit(event)}
			onDragOver={(event) => event.preventDefault()}
			onDrop={(event) => {
				event.preventDefault();
				if (!uploading) add(event.dataTransfer.files);
			}}
		>
			<Field label="Batch name (optional)">
				<input
					className={fields}
					maxLength={140}
					name="title"
					disabled={Boolean(batchId.current)}
				/>
			</Field>
			<Field label="Instructions or notes">
				<textarea
					className={fields}
					rows={3}
					name="instructions"
					maxLength={8000}
					disabled={Boolean(batchId.current)}
				/>
			</Field>
			<Field label="Source links (one per line)">
				<textarea
					className={fields}
					rows={2}
					name="urls"
					disabled={Boolean(batchId.current)}
				/>
			</Field>
			<Field label="Group for newly added files (optional)">
				<input
					className={fields}
					value={group}
					maxLength={120}
					onChange={(event) => setGroup(event.target.value)}
					placeholder="A product, SKU or other grouping hint"
				/>
			</Field>
			<WorkingFiles onFiles={add} busy={uploading} />
			<UploadList
				files={files}
				remove={(key) =>
					setFiles((current) => current.filter((entry) => entry.key !== key))
				}
			/>
			{progress && (
				<p role="status" className="text-sm">
					{progress}
				</p>
			)}
			{messages.length > 0 && <ErrorNotice>{messages.join(" · ")}</ErrorNotice>}
			<button className={primary} type="submit" disabled={busy || uploading}>
				{batchId.current ? "Retry remaining files" : "Save intake batch"}
			</button>
			{batchId.current && !uploading && (
				<button
					type="button"
					className={`${secondary} ml-2`}
					onClick={() => {
						if (batchId.current) done(batchId.current);
					}}
				>
					Open saved batch
				</button>
			)}
		</form>
	);
}
function BatchDetail({
	org,
	canEdit,
	data,
	refresh,
	save,
	writeBusy,
}: {
	org: string;
	canEdit: boolean;
	data: InboxDetail;
	refresh: () => Promise<unknown>;
	save: Save;
	writeBusy: boolean;
}) {
	const [files, setFiles] = useState<UploadEntry[]>([]);
	const [group, setGroup] = useState("");
	const [busy, setBusy] = useState(false);
	const [messages, setMessages] = useState<string[]>([]);
	const [notice, setNotice] = useState("");
	const [documentId, setDocumentId] = useState("");
	const { batch, groupingRevision } = data;
	const assets = [...data.assets].sort((a, b) =>
		a.group.localeCompare(b.group),
	);
	const documentAsset = assets.find((asset) => asset.id === documentId);
	const [studioId, setStudioId] = useState<string>();
	const [selectedAssets, setSelectedAssets] = useState<string[]>([]);
	const [regroupLabel, setRegroupLabel] = useState("");
	const regroupRequest = useRef<{ key: string; id: string }>(undefined);
	const [itemForm, setItemForm] = useState<{
		files: string[];
		title: string;
	}>();
	const [createdItem, setCreatedItem] = useState<string>();
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		const result = await uploadAll(org, batch.id, files);
		setFiles(result.failures);
		setMessages(result.messages);
		setNotice(
			result.duplicates
				? `${result.duplicates} duplicate files recognized.`
				: "Files saved.",
		);
		try {
			await refresh();
		} finally {
			setBusy(false);
		}
	}
	const add = (incoming: FileList) => {
		const added = uploadEntries(incoming, group);
		setFiles((current) => [...current, ...added].slice(0, 240));
	};
	return (
		<>
			<section className={`${card} space-y-3`}>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="text-xl font-semibold">{batch.title}</h2>
					<Status>{assets.length} files</Status>
				</div>
				<p className="text-xs text-muted-foreground">
					{formatDate(batch.createdAt)} · <code>{batch.id}</code>
				</p>
				{batch.instructions && (
					<p className="whitespace-pre-wrap text-sm">{batch.instructions}</p>
				)}
				{batch.urls.length > 0 && (
					<ul className="space-y-1">
						{[...new Set(batch.urls)].map((url) => (
							<li key={url} className="truncate text-sm">
								<a
									href={url}
									target="_blank"
									rel="noreferrer"
									className="text-primary underline"
								>
									{url}
								</a>
							</li>
						))}
					</ul>
				)}
			</section>
			{assets.length > 0 && (
				<section className={card}>
					<div className="mb-4 flex flex-wrap items-center justify-between gap-2">
						<h3 className="font-semibold">Batch files</h3>
						{canEdit && (
							<button
								type="button"
								className={secondary}
								disabled={!selectedAssets.length}
								onClick={() => {
									const grouped = assets.filter((asset) =>
										selectedAssets.includes(asset.id),
									);
									const title =
										grouped[0]?.group &&
										grouped.every((asset) => asset.group === grouped[0]?.group)
											? grouped[0].group
											: "";
									setItemForm({ files: [...selectedAssets], title });
								}}
							>
								Create item from selected files
							</button>
						)}
					</div>
					{canEdit && selectedAssets.length > 0 && (
						<form
							className="mb-4 flex flex-wrap items-end gap-2 rounded-md border p-3"
							onSubmit={async (event) => {
								event.preventDefault();
								const assetIds = [...selectedAssets].sort();
								const group = regroupLabel.trim();
								const key = JSON.stringify([groupingRevision, group, assetIds]);
								if (regroupRequest.current?.key !== key)
									regroupRequest.current = { key, id: browserId() };
								const id = regroupRequest.current.id;
								if (
									await save(() => ({
										action: "inbox.regroup",
										organizationId: org,
										id,
										batchId: batch.id,
										expectedRevision: groupingRevision,
										assetIds,
										group,
									}))
								) {
									setSelectedAssets([]);
									setRegroupLabel("");
									regroupRequest.current = undefined;
								}
							}}
						>
							<Field label="Move selected files to group">
								<input
									className={fields}
									maxLength={120}
									placeholder="Leave blank to ungroup"
									value={regroupLabel}
									onChange={(event) => setRegroupLabel(event.target.value)}
								/>
							</Field>
							<button type="submit" className={secondary} disabled={writeBusy}>
								Apply group to {selectedAssets.length}{" "}
								{selectedAssets.length === 1 ? "file" : "files"}
							</button>
						</form>
					)}
					<div className="grid grid-cols-[repeat(auto-fill,minmax(125px,1fr))] gap-3">
						{assets.map((asset) => (
							<div key={asset.id} className="min-w-0">
								<AssetTile org={org} asset={asset} />
								{asset.group !== asset.uploadGroup && (
									<p className="break-words text-xs text-muted-foreground">
										Uploaded in {asset.uploadGroup || "no group"}
									</p>
								)}
								{asset.mediaType.startsWith("image/") && (
									<button
										type="button"
										className="mt-1 inline-flex items-center gap-1 rounded px-1 text-xs text-primary hover:underline"
										aria-label={`Edit or review ${asset.name}`}
										onClick={() => setStudioId(asset.id)}
									>
										<IconCamera size={14} /> Image studio
									</button>
								)}
								{canEdit && (
									<label className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
										<input
											type="checkbox"
											aria-label={`Select ${asset.name}`}
											checked={selectedAssets.includes(asset.id)}
											disabled={
												selectedAssets.length >= 64 &&
												!selectedAssets.includes(asset.id)
											}
											onChange={(event) => {
												const checked = event.currentTarget.checked;
												setSelectedAssets((current) =>
													checked
														? [...current, asset.id]
														: current.filter((id) => id !== asset.id),
												);
											}}
										/>{" "}
										Select file
									</label>
								)}
							</div>
						))}
					</div>
				</section>
			)}
			{studioId && (
				<Suspense fallback={<p role="status">Opening image studio…</p>}>
					<ImageStudio
						org={org}
						batchId={batch.id}
						assets={assets}
						initialId={studioId}
						canEdit={canEdit}
						onClose={() => setStudioId(undefined)}
						onSaved={() => void refresh()}
					/>
				</Suspense>
			)}
			{itemForm && (
				<section className={card}>
					<div className="mb-3 flex items-center justify-between">
						<h3 className="font-semibold">Working item from selected files</h3>
						<button
							type="button"
							className={secondary}
							onClick={() => setItemForm(undefined)}
						>
							Cancel
						</button>
					</div>
					<ItemForm
						key={itemForm.files.join(",")}
						org={org}
						busy={writeBusy}
						save={save}
						starter={itemForm}
						done={(id) => {
							setSelectedAssets([]);
							setItemForm(undefined);
							setCreatedItem(id);
						}}
					/>
				</section>
			)}
			{createdItem && (
				<Link
					to="/app/workbench/$view"
					params={{ view: "items" }}
					search={{ org, id: createdItem }}
					className={secondary}
				>
					Open created item <IconArrowRight size={16} />
				</Link>
			)}
			{assets.some((asset) => !asset.mediaType.startsWith("image/")) && (
				<section className={card}>
					<Field label="Acquisition document">
						<select
							className={fields}
							value={documentId}
							onChange={(event) => setDocumentId(event.target.value)}
						>
							<option value="">Choose a document to review</option>
							{assets
								.filter((asset) => !asset.mediaType.startsWith("image/"))
								.map((asset) => (
									<option key={asset.id} value={asset.id}>
										{asset.name}
									</option>
								))}
						</select>
					</Field>
					{documentAsset?.mediaType === "application/pdf" && (
						<DocumentSourceReview
							key={documentAsset.id}
							source={assetUrl(org, documentAsset.id)}
							name={documentAsset.name}
							bytes={documentAsset.bytes}
							sha256={documentAsset.sha256}
						/>
					)}
					{documentId && (
						<EvidencePanel
							key={documentId}
							organizationId={org}
							assetId={documentId}
							canEdit={canEdit}
						/>
					)}
				</section>
			)}
			{canEdit && (
				<form
					className={`${card} space-y-3`}
					onSubmit={(event) => void submit(event)}
					onDragOver={(event) => event.preventDefault()}
					onDrop={(event) => {
						event.preventDefault();
						if (!busy) add(event.dataTransfer.files);
					}}
				>
					<h3 className="font-semibold">Add batch files</h3>
					<Field label="Group for newly added files (optional)">
						<input
							className={fields}
							value={group}
							maxLength={120}
							onChange={(event) => setGroup(event.target.value)}
						/>
					</Field>
					<WorkingFiles onFiles={add} busy={busy} />
					<UploadList
						files={files}
						remove={(key) =>
							setFiles((current) =>
								current.filter((entry) => entry.key !== key),
							)
						}
					/>
					{messages.length > 0 && (
						<ErrorNotice>{messages.join(" · ")}</ErrorNotice>
					)}
					{notice && (
						<p role="status" className="text-sm text-muted-foreground">
							{notice}
						</p>
					)}
					<button
						className={primary}
						type="submit"
						disabled={busy || !files.length}
					>
						{busy ? "Uploading…" : "Upload selected files"}
					</button>
				</form>
			)}
		</>
	);
}
const PdfPreview = lazy(() => import("./pdf-preview"));
const ImageStudio = lazy(() => import("./image-studio"));

function AssetTile({ asset, org }: { asset: Asset; org: string }) {
	const image = ["image/jpeg", "image/png", "image/webp"].includes(
		asset.mediaType,
	);
	const pdf = asset.mediaType === "application/pdf";
	const [preview, setPreview] = useState(false);
	const tile =
		"flex aspect-[4/3] w-full items-center justify-center bg-muted/60 text-muted-foreground";
	return (
		<article className="min-w-0 overflow-hidden rounded-lg border bg-background">
			{pdf ? (
				<>
					<button
						type="button"
						className={tile}
						aria-label={`Preview ${asset.name}`}
						onClick={() => setPreview(true)}
					>
						<IconFile size={26} />
					</button>
					{preview && (
						<Suspense
							fallback={
								<p role="status" className="p-2 text-xs">
									Loading PDF preview…
								</p>
							}
						>
							<PdfPreview
								source={assetUrl(org, asset.id)}
								name={asset.name}
								sizeBytes={asset.bytes}
								onClose={() => setPreview(false)}
							/>
						</Suspense>
					)}
				</>
			) : (
				<a
					href={assetUrl(org, asset.id, !image)}
					target={image ? "_blank" : undefined}
					rel="noreferrer"
					aria-label={`${image ? "Preview" : "Download"} ${asset.name}`}
					className={tile}
				>
					{image ? (
						<AssetImage
							key={asset.id}
							src={assetUrl(org, asset.id)}
							alt={asset.name}
							className="h-full w-full object-contain"
						/>
					) : (
						<IconFile size={26} />
					)}
				</a>
			)}

			<div className="space-y-1 p-2">
				<p className="truncate text-xs font-semibold" title={asset.name}>
					{asset.name}
				</p>
				<p className="truncate text-xs text-muted-foreground">
					{asset.group || (asset.originalId ? "Derivative" : "Original")}
				</p>
				<details className="text-xs text-muted-foreground">
					<summary>File details</summary>
					<code className="break-all">{asset.id}</code>
					{asset.recipe && <p className="break-words">{asset.recipe}</p>}
					<a
						className="mt-1 flex items-center gap-1 underline"
						href={assetUrl(org, asset.id, true)}
					>
						<IconDownload size={12} /> Download
					</a>
				</details>
			</div>
		</article>
	);
}

function ItemForm({
	org,
	item,
	starter,
	busy,
	save,
	done,
}: FormProps & { item?: Item; starter?: { title: string; files: string[] } }) {
	const data = item?.data;
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const id = await save(() => {
			const input = itemInput.parse({
				title: string(form, "title"),
				sku: string(form, "sku"),
				identifier: string(form, "identifier"),
				quantity: Number(form.get("quantity")),
				receipt: form.get("receipt"),
				observations: string(form, "observations"),
				assetIds: lines(string(form, "assets")),
				invoiceLines: lines(string(form, "invoice-lines")).map((row) => {
					const [reviewId, lineId, quantity] = row.split(/\s*\|\s*/u);
					return { reviewId, lineId, quantity: Number(quantity) };
				}),
				inventoryReference: string(form, "inventory"),
			});
			return item
				? {
						action: "items.revise",
						organizationId: org,
						id: item.id,
						expectedRevision: item.revision,
						item: input,
					}
				: {
						action: "items.create",
						organizationId: org,
						id: browserId(),
						item: input,
					};
		});
		if (id) done(id);
	}
	return (
		<form className="space-y-3" onSubmit={(event) => void submit(event)}>
			<Field label="Product name">
				<input
					name="title"
					required
					maxLength={160}
					defaultValue={data?.title ?? starter?.title}
					className={fields}
				/>
			</Field>
			<div className="grid gap-3 sm:grid-cols-2">
				<Field label="Working SKU">
					<input
						name="sku"
						maxLength={80}
						defaultValue={data?.sku}
						className={fields}
					/>
				</Field>
				<Field label="Product identifier">
					<input
						name="identifier"
						maxLength={120}
						defaultValue={data?.identifier}
						placeholder="MPN, GTIN or model number"
						className={fields}
					/>
				</Field>
				<Field label="Quantity">
					<input
						name="quantity"
						type="number"
						min={1}
						max={100000}
						required
						defaultValue={data?.quantity ?? 1}
						className={fields}
					/>
				</Field>
				<Field label="Receipt status">
					<select
						name="receipt"
						defaultValue={data?.receipt ?? "unknown"}
						className={fields}
					>
						<option value="unknown">Unknown</option>
						<option value="ordered">Ordered</option>
						<option value="received">Received</option>
						<option value="verified">Verified</option>
					</select>
				</Field>
			</div>
			<Field label="Observations">
				<textarea
					name="observations"
					rows={3}
					maxLength={8000}
					defaultValue={data?.observations}
					placeholder="Condition, tests, accessories or unresolved questions"
					className={fields}
				/>
			</Field>
			<Field label="Source asset IDs (one per line)">
				<textarea
					name="assets"
					rows={3}
					defaultValue={(data?.assetIds ?? starter?.files)?.join("\n")}
					placeholder="Find IDs under File details in Inbox"
					className={fields}
				/>
			</Field>
			<Field label="Invoice line links (review ID | line ID | quantity)">
				<textarea
					name="invoice-lines"
					rows={2}
					defaultValue={data?.invoiceLines
						?.map(
							(link) => `${link.reviewId} | ${link.lineId} | ${link.quantity}`,
						)
						.join("\n")}
					placeholder="One ordered line per row. Link the source document above."
					className={fields}
				/>
			</Field>
			<Field label="Existing inventory reference">
				<input
					name="inventory"
					maxLength={160}
					defaultValue={data?.inventoryReference}
					className={fields}
				/>
			</Field>
			<button type="submit" disabled={busy} className={primary}>
				{item ? "Save item revision" : "Create working item"}
			</button>
			{item && (
				<span className="ml-3 text-xs text-muted-foreground">
					Revision {item.revision}
				</span>
			)}
		</form>
	);
}
function RequestForm({ org, busy, save, done }: FormProps) {
	const [human, setHuman] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const id = await save(() => ({
			action: "requests.create",
			organizationId: org,
			id: browserId(),
			request: {
				title: string(form, "title"),
				instructions: string(form, "instructions"),
				assignee: human
					? { kind: "human", name: string(form, "person") }
					: { kind: "agent" },
				batchId: string(form, "batchId") || undefined,
				itemId: string(form, "itemId") || undefined,
			},
		}));
		if (id) done(id);
	}
	return (
		<form onSubmit={(event) => void submit(event)} className="space-y-3">
			<Field label="Request title">
				<input name="title" required maxLength={140} className={fields} />
			</Field>
			<Field label="Instructions">
				<textarea
					name="instructions"
					required
					maxLength={8000}
					rows={5}
					className={fields}
				/>
			</Field>
			<Field label="Assign to">
				<select
					className={fields}
					value={human ? "human" : "agent"}
					onChange={(event) => setHuman(event.target.value === "human")}
				>
					<option value="agent">Agent</option>
					<option value="human">Person</option>
				</select>
			</Field>
			{human && (
				<Field label="Person">
					<input name="person" required maxLength={100} className={fields} />
				</Field>
			)}
			<Field label="Related batch ID (optional)">
				<input name="batchId" className={fields} />
			</Field>
			<Field label="Related item ID (optional)">
				<input name="itemId" className={fields} />
			</Field>
			<button className={primary} type="submit" disabled={busy}>
				Create request
			</button>
		</form>
	);
}
type Save = FormProps["save"];
function RequestPanel({
	data,
	org,
	canEdit,
	save,
	busy,
}: {
	data: RequestDetail;
	org: string;
	canEdit: boolean;
	save: Save;
	busy: boolean;
}) {
	const { request, events } = data;
	const assigned =
		request.input.assignee.kind === "agent"
			? "Agent"
			: request.input.assignee.name;
	const activeLease =
		request.state === "claimed" &&
		request.leaseUntil &&
		request.leaseUntil > new Date();
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const value = string(form, "response");
		const decision = (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
			"value",
		);
		const base = {
			organizationId: org,
			id: request.id,
			expectedRevision: request.revision,
		};
		await save(() =>
			request.state === "submitted"
				? {
						...base,
						action: "requests.review",
						decision: decision === "accept" ? "accept" : "revise",
						note: value,
					}
				: { ...base, action: "requests.respond", result: value },
		);
	}
	return (
		<>
			<section className={`${card} space-y-3`}>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="text-lg font-semibold">{request.input.title}</h2>
					<Status>
						{request.state === "claimed" && !activeLease
							? "Claim expired"
							: request.state}
					</Status>
				</div>
				<div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
					<span>{assigned}</span>
					<span>Revision {request.revision}</span>
					<code>{request.id}</code>
				</div>
				<p className="whitespace-pre-wrap text-sm">
					{request.input.instructions}
				</p>
				{request.input.batchId && (
					<Link
						to="/app/workbench/$view"
						params={{ view: "inbox" }}
						search={{ org, id: request.input.batchId }}
						className="text-sm text-primary underline"
					>
						Open related batch
					</Link>
				)}
				{request.input.itemId && (
					<Link
						to="/app/workbench/$view"
						params={{ view: "items" }}
						search={{ org, id: request.input.itemId }}
						className="text-sm text-primary underline"
					>
						Open related item
					</Link>
				)}
				{activeLease && (
					<p className="text-sm text-muted-foreground">
						Lease expires{" "}
						{new Date(
							activeLease ? (request.leaseUntil as Date) : new Date(),
						).toLocaleTimeString()}
						.
					</p>
				)}
				{request.note && (
					<div className="rounded-lg border bg-muted/55 p-3">
						<h3 className="text-xs font-semibold">Review note</h3>
						<p className="mt-1 whitespace-pre-wrap text-sm">{request.note}</p>
					</div>
				)}
				{request.checkpoint && (
					<div className="rounded-lg border bg-muted/55 p-3">
						<h3 className="text-xs font-semibold">Checkpoint</h3>
						<p className="mt-1 whitespace-pre-wrap text-sm">
							{request.checkpoint}
						</p>
					</div>
				)}
				{request.result && (
					<div className="rounded-lg border bg-muted/55 p-3">
						<h3 className="text-xs font-semibold">
							{request.state === "open" ? "Previous submission" : "Submission"}
						</h3>
						<p className="mt-1 whitespace-pre-wrap text-sm">{request.result}</p>
					</div>
				)}
				{request.state === "open" &&
					request.input.assignee.kind === "agent" && (
						<div className="space-y-1 rounded-lg border border-dashed p-3">
							<p className="text-xs text-muted-foreground">
								Discover pending agent work from an authenticated CLI session.
							</p>
							<code className="break-all text-xs">
								bun run resaleflow pending
							</code>
						</div>
					)}
			</section>
			{canEdit &&
				(request.state === "submitted" ||
					(request.state === "open" &&
						request.input.assignee.kind === "human")) && (
					<form
						onSubmit={(event) => void submit(event)}
						className={`${card} space-y-3`}
					>
						<Field
							label={request.state === "submitted" ? "Review note" : "Response"}
						>
							<textarea
								rows={3}
								required
								maxLength={8000}
								name="response"
								className={fields}
							/>
						</Field>
						<div className="flex flex-wrap gap-2">
							<button
								className={primary}
								type="submit"
								value="accept"
								disabled={busy}
							>
								{request.state === "submitted"
									? "Accept result"
									: "Submit response"}
							</button>
							{request.state === "submitted" && (
								<button
									className={secondary}
									type="submit"
									value="revise"
									disabled={busy}
								>
									Request revision
								</button>
							)}
						</div>
					</form>
				)}
			<section className={card}>
				<h3 className="mb-3 font-semibold">Activity</h3>
				<ol className="divide-y">
					{events.map((event) => (
						<li key={event.revision} className="py-2 text-sm">
							<p className="capitalize">
								<span className="font-medium">{event.action}</span>{" "}
								<span className="text-xs text-muted-foreground">
									· Revision {event.revision}
								</span>
							</p>
							{event.content && (
								<p className="whitespace-pre-wrap break-words text-muted-foreground">
									{event.content}
								</p>
							)}
						</li>
					))}
				</ol>
			</section>
		</>
	);
}

function emptyProposal(item?: Item): ProposalInput {
	return {
		title: item?.data.title.slice(0, 80) ?? "",
		description: "",
		category: "",
		condition: "",
		conditionEvidence: "",
		quantity: item?.data.quantity ?? 1,
		saleMode: "unit",
		price: null,
		currency: "USD",
		alternatives: [],
		specifics: [],
		images: [],
		package: null,
		cost: null,
		research: [],
		questions: [],
	};
}
function ProposalForm({
	org,
	edit,
	items,
	busy,
	save,
	done,
}: FormProps & { items: Item[]; edit?: ProposalDetail["proposal"] }) {
	const [itemId, setItemId] = useState(edit?.itemId ?? "");
	const draggedImage = useRef<string>(null);
	const item = items.find((entry) => entry.id === itemId);
	const [imageRows, setImageRows] = useState(() =>
		(edit?.data.images ?? []).map((image) => ({
			...image,
			key: browserId(),
		})),
	);
	function moveImage(key: string, index: number) {
		setImageRows((rows) => {
			const from = rows.findIndex((row) => row.key === key);
			if (from < 0 || index < 0 || index >= rows.length || from === index)
				return rows;
			const next = [...rows];
			const [selected] = next.splice(from, 1);
			next.splice(index, 0, selected);
			return next;
		});
	}
	const data = edit?.data ?? emptyProposal(item);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const id = await save(() => {
			const optionalPackage = [
				"weightGrams",
				"lengthMm",
				"widthMm",
				"heightMm",
			];
			const packageValues = Object.fromEntries(
				optionalPackage.map((name) => [name, string(form, name)]),
			);
			const proposal = proposalInput.parse({
				title: string(form, "title"),
				description: string(form, "description"),
				category: string(form, "category"),
				condition: string(form, "condition"),
				conditionEvidence: string(form, "conditionEvidence"),
				price: string(form, "price") || null,
				currency: string(form, "currency").toUpperCase(),
				quantity: Number(form.get("quantity")),
				saleMode: form.get("saleMode"),
				cost: string(form, "cost") || null,
				questions: lines(string(form, "questions")),
				research: lines(string(form, "research")),
				specifics: lines(string(form, "specifics")).map((line) => {
					const [name, ...value] = line.split("=");
					return { name, value: value.join("=") };
				}),
				alternatives: lines(string(form, "alternatives")).map((line) => {
					const [label, ...amount] = line.split("=");
					return { label, amount: amount.join("=") };
				}),
				images: imageRows.map(({ key: _key, ...image }) => image),
				package: Object.values(packageValues).some(Boolean)
					? packageValues
					: null,
			});
			return edit
				? {
						action: "proposals.revise",
						organizationId: org,
						id: edit.id,
						expectedRevision: edit.revision,
						proposal,
					}
				: {
						action: "proposals.create",
						organizationId: org,
						id: browserId(),
						itemId,
						proposal,
					};
		});
		if (id) done(id);
	}
	return (
		<form onSubmit={(event) => void submit(event)} className="space-y-3">
			{!edit && (
				<Field label="Working item">
					<select
						required
						value={itemId}
						onChange={(event) => setItemId(event.target.value)}
						className={fields}
					>
						<option value="">Choose an item</option>
						{items.map((entry) => (
							<option key={entry.id} value={entry.id}>
								{entry.data.title}
							</option>
						))}
					</select>
				</Field>
			)}
			{!edit && items.length === 0 && (
				<p className="text-sm text-muted-foreground">
					Create a working item before preparing a proposal.
				</p>
			)}
			<div key={itemId} className="space-y-3">
				<Field label="Listing title">
					<input
						name="title"
						required
						maxLength={80}
						defaultValue={data.title}
						className={fields}
					/>
				</Field>
				<Field label="Description">
					<textarea
						name="description"
						rows={4}
						maxLength={12000}
						defaultValue={data.description}
						className={fields}
					/>
				</Field>
				<div className="grid gap-3 sm:grid-cols-2">
					<Field label="eBay category">
						<input
							name="category"
							maxLength={100}
							defaultValue={data.category}
							className={fields}
						/>
					</Field>
					<Field label="Condition">
						<input
							name="condition"
							maxLength={100}
							defaultValue={data.condition}
							className={fields}
						/>
					</Field>
					<Field label="Quantity">
						<input
							name="quantity"
							type="number"
							min={1}
							max={100000}
							step={1}
							required
							defaultValue={data.quantity}
							className={fields}
						/>
					</Field>
					<Field label="Sale mode">
						<select
							name="saleMode"
							className={fields}
							defaultValue={data.saleMode}
						>
							<option value="unit">Unit</option>
							<option value="lot">Lot</option>
							<option value="set">Set</option>
						</select>
					</Field>
				</div>
				<Field label="Condition evidence">
					<textarea
						name="conditionEvidence"
						rows={2}
						maxLength={4000}
						defaultValue={data.conditionEvidence}
						className={fields}
					/>
				</Field>
				<div className="grid gap-3 sm:grid-cols-3">
					<Field label="Listing price">
						<input
							inputMode="decimal"
							name="price"
							defaultValue={data.price ?? ""}
							className={fields}
						/>
					</Field>
					<Field label="Currency">
						<input
							name="currency"
							required
							maxLength={3}
							defaultValue={data.currency}
							className={fields}
						/>
					</Field>
					<Field label="Provisional cost">
						<input
							inputMode="decimal"
							name="cost"
							defaultValue={data.cost ?? ""}
							className={fields}
						/>
					</Field>
				</div>
				<Field label="Price alternatives (label=amount)">
					<textarea
						name="alternatives"
						rows={2}
						defaultValue={data.alternatives
							.map(({ label, amount }) => `${label}=${amount}`)
							.join("\n")}
						className={fields}
					/>
				</Field>
				<Field label="Item specifics (name=value)">
					<textarea
						name="specifics"
						rows={2}
						defaultValue={data.specifics
							.map(({ name, value }) => `${name}=${value}`)
							.join("\n")}
						className={fields}
					/>
				</Field>
				<Field label="Research references">
					<textarea
						name="research"
						rows={2}
						defaultValue={data.research.join("\n")}
						className={fields}
					/>
				</Field>
				<Field label="Outstanding questions">
					<textarea
						name="questions"
						rows={2}
						defaultValue={data.questions.join("\n")}
						className={fields}
					/>
				</Field>
				<details className="rounded-lg border p-3">
					<summary className="cursor-pointer text-sm font-medium">
						Packaging dimensions and weight
					</summary>
					<div className="mt-3 grid gap-2 sm:grid-cols-2">
						{(
							[
								["weightGrams", "Weight (g)"],
								["lengthMm", "Length (mm)"],
								["widthMm", "Width (mm)"],
								["heightMm", "Height (mm)"],
							] as const
						).map(([name, label]) => (
							<Field key={name} label={label}>
								<input
									inputMode="decimal"
									name={name}
									defaultValue={data.package?.[name]}
									className={fields}
								/>
							</Field>
						))}
					</div>
				</details>
				<fieldset className="space-y-2 rounded-lg border p-3">
					<legend className="px-1 text-sm font-semibold">
						Listing images in order
					</legend>
					{imageRows.map((image, index) => {
						function update(change: Partial<ProposalInput["images"][number]>) {
							setImageRows((current) =>
								current.map((value, row) =>
									row === index ? { ...value, ...change } : value,
								),
							);
						}
						return (
							// biome-ignore lint/a11y/noStaticElementInteractions: Pointer reorder supplements the native reorder buttons.
							<div
								key={image.key}
								className="space-y-2 rounded-lg border bg-muted/35 p-2"
								onDragOver={(event) => {
									if (draggedImage.current) event.preventDefault();
								}}
								onDrop={(event) => {
									if (!draggedImage.current) return;
									event.preventDefault();
									moveImage(draggedImage.current, index);
									draggedImage.current = null;
								}}
							>
								<div className="flex justify-between gap-2">
									{/* biome-ignore lint/a11y/noStaticElementInteractions: Pointer-only handle has equivalent native buttons beside it. */}
									<span
										className="cursor-grab text-xs font-semibold"
										draggable
										onDragStart={(event) => {
											draggedImage.current = image.key;
											event.dataTransfer.setData(
												"text/plain",
												"reorder-listing-image",
											);
											event.dataTransfer.effectAllowed = "move";
										}}
										onDragEnd={() => {
											draggedImage.current = null;
										}}
									>
										{index === 0 ? "Hero image" : `Image ${index + 1}`}
									</span>
									<div className="flex gap-2">
										{index > 0 && (
											<button
												type="button"
												className="text-xs text-primary hover:underline"
												onClick={() => moveImage(image.key, 0)}
											>
												Make hero
											</button>
										)}
										{index + 1 < imageRows.length && (
											<button
												type="button"
												aria-label={`Move image ${index + 1} down`}
												onClick={() => moveImage(image.key, index + 1)}
											>
												<IconArrowDown size={15} />
											</button>
										)}
										<button
											type="button"
											aria-label={`Remove image ${index + 1}`}
											onClick={() =>
												setImageRows((current) =>
													current.filter((_, row) => row !== index),
												)
											}
										>
											<IconX size={15} />
										</button>
									</div>
								</div>
								<Field label="Asset ID">
									<input
										value={image.assetId}
										required
										onChange={(event) =>
											update({ assetId: event.target.value.trim() })
										}
										className={fields}
									/>
								</Field>
								<div className="grid gap-2 sm:grid-cols-2">
									<Field label="Image type">
										<select
											value={image.kind}
											onChange={(event) =>
												update({
													kind:
														event.target.value === "stock" ? "stock" : "actual",
												})
											}
											className={fields}
										>
											<option value="actual">Actual product</option>
											<option value="stock">Stock image</option>
										</select>
									</Field>
									<Field label="Usage rights">
										<select
											value={image.rights}
											onChange={(event) => {
												const rights = event.target.value;
												if (
													rights === "operator-owned" ||
													rights === "licensed" ||
													rights === "unverified"
												)
													update({ rights });
											}}
											className={fields}
										>
											<option value="unverified">Unverified</option>
											<option value="operator-owned">Operator-owned</option>
											<option value="licensed">Licensed</option>
										</select>
									</Field>
								</div>
								<Field label="Image source or rights evidence">
									<input
										value={image.source}
										maxLength={1000}
										onChange={(event) => update({ source: event.target.value })}
										className={fields}
									/>
								</Field>
							</div>
						);
					})}
					<button
						type="button"
						className={secondary}
						disabled={imageRows.length >= 16}
						onClick={() =>
							setImageRows((current) => [
								...current,
								{
									key: browserId(),
									assetId: "",
									kind: "actual",
									rights: "unverified",
									source: "",
								},
							])
						}
					>
						<IconPlus size={15} /> Add image
					</button>
				</fieldset>
			</div>
			<button type="submit" disabled={busy || !itemId} className={primary}>
				{edit ? "Save new revision" : "Create proposal"}
			</button>
		</form>
	);
}
function ProposalPanel({
	org,
	canEdit,
	data,
	save,
	busy,
}: {
	org: string;
	canEdit: boolean;
	data: ProposalDetail;
	save: Save;
	busy: boolean;
}) {
	const { proposal, item, versions, reviews, blockers } = data;
	const [editing, setEditing] = useState(false);
	const [exportError, setExportError] = useState("");
	const approved = proposal.state === "approved";
	async function download(revision: number, zip = false) {
		setExportError("");
		try {
			const result = await workbenchRead({
				data: {
					action: "packages.export",
					organizationId: org,
					id: proposal.id,
					revision,
				},
			});
			if (!("format" in result)) throw new Error("Invalid manifest");
			const payload = zip
				? await (await import("./packages")).createListingZip(
						result,
						async (asset) => {
							const response = await fetch(assetUrl(org, asset.assetId, true), {
								signal: AbortSignal.timeout(35_000),
							});
							if (!response.ok) throw new Error("Asset download failed.");
							return new Uint8Array(await response.arrayBuffer());
						},
					)
				: JSON.stringify(result, null, 2);
			const url = URL.createObjectURL(
				new Blob(
					[typeof payload === "string" ? payload : new Uint8Array(payload)],
					{ type: zip ? "application/zip" : "application/json" },
				),
			);
			const link = document.createElement("a");
			link.href = url;
			link.download = `listing-${proposal.id}-r${revision}.${zip ? "zip" : "json"}`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch {
			setExportError(
				"The approved package could not be downloaded. Check asset availability and package size.",
			);
		}
	}
	async function review(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const decision = (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
			"value",
		);
		await save(() => ({
			action: "proposals.review",
			id: proposal.id,
			organizationId: org,
			expectedRevision: proposal.revision,
			expectedItemRevision: item.revision,
			decision: decision === "approve" ? "approve" : "reject",
			note: string(form, "note"),
		}));
	}
	return (
		<>
			<section className={`${card} space-y-3`}>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<h2 className="text-xl font-semibold">{proposal.data.title}</h2>
					<Status>{proposal.state}</Status>
				</div>
				<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
					<span>Revision {proposal.revision}</span>
					<span>·</span>
					<Link
						to="/app/workbench/$view"
						params={{ view: "items" }}
						search={{ org, id: item.id }}
						className="text-primary underline"
					>
						{item.data.title}
					</Link>
				</div>
				<dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
					<div>
						<dt className="text-xs text-muted-foreground">Price</dt>
						<dd>
							{proposal.data.price
								? `${proposal.data.currency} ${proposal.data.price}`
								: "Unknown"}
						</dd>
					</div>
					<div>
						<dt className="text-xs text-muted-foreground">Quantity</dt>
						<dd>{proposal.data.quantity}</dd>
					</div>
					<div>
						<dt className="text-xs text-muted-foreground">Condition</dt>
						<dd>{proposal.data.condition || "Unknown"}</dd>
					</div>
				</dl>
				{proposal.data.description && (
					<p className="whitespace-pre-wrap text-sm">
						{proposal.data.description}
					</p>
				)}
				{proposal.data.images.length > 0 && (
					<div className="grid grid-cols-[repeat(auto-fill,minmax(90px,1fr))] gap-2">
						{proposal.data.images.map((image) => (
							<figure
								key={image.assetId}
								className="overflow-hidden rounded-lg border bg-muted/35"
							>
								<AssetImage
									src={assetUrl(org, image.assetId)}
									alt={
										image.kind === "actual" ? "Actual product" : "Stock image"
									}
									className="aspect-square w-full object-contain"
								/>
								<figcaption className="px-2 py-1.5 text-xs capitalize">
									{image.kind} · {image.rights}
								</figcaption>
							</figure>
						))}
					</div>
				)}
				<div className="flex flex-wrap gap-2">
					{canEdit && (
						<button
							type="button"
							className={secondary}
							onClick={() => setEditing(!editing)}
						>
							{editing ? "Close editor" : "Edit proposal"}
						</button>
					)}
					{approved && (
						<>
							<button
								type="button"
								className={secondary}
								onClick={() => void download(proposal.revision, true)}
							>
								<IconDownload size={16} /> Listing ZIP
							</button>
							<button
								type="button"
								className={secondary}
								onClick={() => void download(proposal.revision)}
							>
								JSON manifest
							</button>
						</>
					)}
				</div>
				{exportError && <ErrorNotice>{exportError}</ErrorNotice>}
			</section>
			{approved && (
				<DeliveryPanel
					organizationId={org}
					proposalId={proposal.id}
					revision={proposal.revision}
				/>
			)}

			{editing && (
				<section className={card}>
					<h3 className="mb-4 font-semibold">Edit proposal</h3>
					<ProposalForm
						org={org}
						busy={busy}
						edit={proposal}
						items={[item]}
						save={save}
						done={() => setEditing(false)}
					/>
				</section>
			)}
			{!editing && proposal.state === "draft" && (
				<section className={`${card} space-y-3`}>
					<h3 className="font-semibold">Readiness</h3>
					{blockers.length > 0 ? (
						<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
							{blockers.map((blocker) => (
								<li key={blocker}>{blocker}</li>
							))}
						</ul>
					) : (
						<p className="text-sm text-muted-foreground">
							Ready for human review.
						</p>
					)}
					{data.canReview && (
						<form
							className="space-y-2"
							onSubmit={(event) => void review(event)}
						>
							<Field label="Review note">
								<textarea
									name="note"
									rows={2}
									maxLength={8000}
									className={fields}
								/>
							</Field>
							<div className="flex flex-wrap gap-2">
								<button
									type="submit"
									value="approve"
									disabled={busy || blockers.length > 0}
									className={primary}
								>
									Approve revision {proposal.revision}
								</button>
								<button
									type="submit"
									value="reject"
									disabled={busy}
									className={secondary}
								>
									Reject revision
								</button>
							</div>
						</form>
					)}
				</section>
			)}
			<PricingPanel
				price={proposal.data.price ?? undefined}
				currency={proposal.data.currency}
				cost={proposal.data.cost ?? undefined}
			/>
			<section className={card}>
				<h3 className="mb-3 font-semibold">Revision history</h3>
				<ul className="divide-y">
					{versions.map((version) => {
						const reviewed = reviews.find(
							(entry) => entry.revision === version.revision,
						);
						return (
							<li
								key={version.revision}
								className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
							>
								<div>
									<span className="font-medium">
										Revision {version.revision}
									</span>
									<span className="ml-2 text-xs text-muted-foreground">
										{formatDate(version.createdAt)} · {version.data.title}
									</span>
									{reviewed?.note && (
										<p className="whitespace-pre-wrap text-xs text-muted-foreground">
											{reviewed.note}
										</p>
									)}
								</div>
								{reviewed && (
									<Status>
										{reviewed.decision === "approve" ? "Approved" : "Rejected"}
									</Status>
								)}
								{reviewed?.decision === "approve" &&
									version.revision !== proposal.revision && (
										<button
											type="button"
											className={secondary}
											onClick={() => void download(version.revision)}
										>
											Download manifest
										</button>
									)}
							</li>
						);
					})}
				</ul>
			</section>
		</>
	);
}
