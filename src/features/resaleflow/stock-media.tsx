import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { AssetImage } from "./asset-image";
import { browserId } from "./browser-id";
import {
	type StockRights,
	stockCreateInput,
	stockReviewInput,
} from "./stock-media.contracts";
import {
	stockInspect,
	stockList,
	stockRegister,
	stockReview,
} from "./stock-media.functions";

const field =
	"w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm";
const button =
	"rounded-md border bg-background px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50";
const primary =
	"rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50";
const captions: Record<StockRights["status"], string> = {
	unverified: "Unverified",
	licensed: "Licensed",
	"operator-owned": "Operator-owned",
	revoked: "Revoked",
};

type Workspace = { id: string; name: string; canEdit: boolean };

export function StockMediaLibrary({
	workspaces,
	workspace,
	selected,
	select,
	selectWorkspace,
	prefilledAsset,
}: {
	workspaces: Workspace[];
	workspace?: Workspace;
	selected?: string;
	select: (id?: string) => void;
	selectWorkspace: (id: string) => void;
	prefilledAsset?: string;
}) {
	const [filter, setFilter] = useState("");
	const [identifier, setIdentifier] = useState("");
	const [before, setBefore] = useState<string>();
	const queryClient = useQueryClient();
	const organizationId = workspace?.id ?? "";
	const list = useQuery({
		queryKey: ["stock-media", organizationId, "list", identifier, before],
		queryFn: () => stockList({ data: { organizationId, identifier, before } }),
		enabled: !!organizationId,
	});
	const inspect = useQuery({
		queryKey: ["stock-media", organizationId, "inspect", selected],
		queryFn: () =>
			stockInspect({ data: { organizationId, id: selected ?? "" } }),
		enabled: !!organizationId && !!selected,
	});
	const refresh = () =>
		queryClient.invalidateQueries({
			queryKey: ["stock-media", organizationId],
		});

	return (
		<div className="space-y-5">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold tracking-tight">Stock media</h1>
					<p className="mt-1 text-sm text-muted-foreground">
						Record reference images and verify rights for the exact product
						variant.
					</p>
				</div>
				{workspace ? (
					<label className="space-y-1 text-sm font-medium">
						Organization
						<select
							className={field}
							value={workspace.id}
							onChange={(event) => selectWorkspace(event.currentTarget.value)}
						>
							{workspaces.map(({ id, name }) => (
								<option key={id} value={id}>
									{name}
								</option>
							))}
						</select>
					</label>
				) : null}
			</div>
			{!workspace ? (
				<Link
					className="text-sm text-primary underline"
					to="/app/organizations"
					search={{ invitation: undefined }}
				>
					Manage organizations
				</Link>
			) : (
				<div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
					<section
						className="min-w-0 self-start space-y-4 rounded-xl border bg-card p-4"
						aria-label="Media library"
					>
						<form
							className="flex flex-wrap items-end gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								setIdentifier(filter.trim());
								setBefore(undefined);
							}}
						>
							<label className="min-w-0 grow space-y-1 text-sm font-medium">
								Exact product identifier
								<input
									className={field}
									value={filter}
									maxLength={120}
									onChange={(event) => setFilter(event.currentTarget.value)}
								/>
							</label>
							<button type="submit" className={button}>
								Filter
							</button>
							{identifier ? (
								<button
									type="button"
									className={button}
									onClick={() => {
										setIdentifier("");
										setFilter("");
										setBefore(undefined);
									}}
								>
									Clear
								</button>
							) : null}
						</form>
						{list.isPending ? (
							<p role="status" className="text-sm">
								Loading media…
							</p>
						) : null}
						{list.isError ? (
							<p role="alert" className="text-sm text-destructive">
								The media library could not be loaded.
							</p>
						) : null}
						{list.data?.items.length === 0 ? (
							<p className="text-sm text-muted-foreground">
								No stock-media records match this view.
							</p>
						) : null}
						<ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							{list.data?.items.map((row) => (
								<li key={row.id} className="min-w-0">
									<button
										type="button"
										className="block w-full overflow-hidden rounded-lg border text-left hover:bg-accent aria-pressed:border-primary"
										aria-pressed={selected === row.id}
										onClick={() => select(row.id)}
									>
										<span className="grid aspect-[4/3] place-items-center bg-muted">
											<AssetImage
												src={assetUrl(organizationId, row.assetId)}
												alt={row.name}
												className="h-full max-h-52 w-full object-contain"
											/>
										</span>
										<span className="block space-y-1 p-3">
											<span className="block truncate font-medium">
												{row.productIdentifier}
											</span>
											<span className="block truncate text-xs text-muted-foreground">
												{captions[row.rights.status]} · {row.name}
											</span>
										</span>
									</button>
								</li>
							))}
						</ul>
						<div className="flex flex-wrap gap-2">
							{before ? (
								<button
									type="button"
									className={button}
									onClick={() => setBefore(undefined)}
								>
									First page
								</button>
							) : null}
							{list.data?.nextCursor ? (
								<button
									type="button"
									className={button}
									onClick={() => setBefore(list.data?.nextCursor ?? undefined)}
								>
									Next page
								</button>
							) : null}
						</div>
					</section>
					<aside className="min-w-0 space-y-4">
						{selected && inspect.isPending ? (
							<p role="status" className="text-sm">
								Loading rights record…
							</p>
						) : null}
						{inspect.isError ? (
							<p role="alert" className="text-sm text-destructive">
								The selected record could not be loaded.
							</p>
						) : null}
						{inspect.data ? (
							<MediaRecord
								key={`${inspect.data.record.id}:${inspect.data.record.revision}`}
								detail={inspect.data}
								organizationId={organizationId}
								canEdit={workspace.canEdit}
								refresh={refresh}
							/>
						) : null}
						{workspace.canEdit ? (
							<RegisterMedia
								organizationId={organizationId}
								prefilledAsset={prefilledAsset}
								onSaved={async (id) => {
									await refresh();
									select(id);
								}}
							/>
						) : null}
					</aside>
				</div>
			)}
		</div>
	);
}

function assetUrl(organizationId: string, id: string) {
	return `/api/v1/resaleflow/assets?${new URLSearchParams({ organizationId, id })}`;
}

function RegisterMedia({
	organizationId,
	prefilledAsset,
	onSaved,
}: {
	organizationId: string;
	prefilledAsset?: string;
	onSaved: (id: string) => Promise<void>;
}) {
	const [status, setStatus] = useState("");
	const [pending, setPending] = useState(false);
	const [retryId, setRetryId] = useState<string>();
	return (
		<form
			className="space-y-3 rounded-xl border bg-card p-4"
			onSubmit={async (event) => {
				event.preventDefault();
				const form = event.currentTarget;
				const fields = new FormData(form);
				const id = retryId ?? browserId();
				const parsed = stockCreateInput.safeParse({
					organizationId,
					id,
					candidate: {
						assetId: fields.get("assetId"),
						sourceUrl: fields.get("sourceUrl"),
						productIdentifier: fields.get("identifier"),
						variantEvidence: fields.get("evidence"),
					},
				});
				if (!parsed.success) {
					setStatus(parsed.error.issues[0].message);
					return;
				}
				setRetryId(id);
				setPending(true);
				setStatus("");
				try {
					const result = await stockRegister({ data: parsed.data });
					if (!result.ok) {
						setStatus(result.message);
						return;
					}
					form.reset();
					setRetryId(undefined);
					setStatus("Candidate recorded.");
					await onSaved(result.id);
				} catch {
					setStatus(
						"The candidate could not be saved. Retry with the same values.",
					);
				} finally {
					setPending(false);
				}
			}}
		>
			<h2 className="font-semibold">Register candidate</h2>
			<p className="text-sm text-muted-foreground">
				Upload the reference original to the Inbox and use its asset ID here.
				The source URL is recorded as evidence.
			</p>
			<label className="block space-y-1 text-sm font-medium">
				Original image asset ID
				<input
					className={field}
					name="assetId"
					defaultValue={prefilledAsset}
					required
				/>
			</label>
			<label className="block space-y-1 text-sm font-medium">
				Source URL
				<input
					className={field}
					name="sourceUrl"
					type="url"
					required
					maxLength={1000}
				/>
			</label>
			<label className="block space-y-1 text-sm font-medium">
				Product identifier
				<input className={field} name="identifier" required maxLength={120} />
			</label>
			<label className="block space-y-1 text-sm font-medium">
				Variant evidence
				<textarea
					className={field}
					name="evidence"
					required
					rows={3}
					maxLength={2000}
				/>
			</label>
			<button type="submit" className={primary} disabled={pending}>
				Record candidate
			</button>
			{status ? (
				<p role="status" className="text-sm">
					{status}
				</p>
			) : null}
		</form>
	);
}

function MediaRecord({
	detail,
	canEdit,
	organizationId,
	refresh,
}: {
	detail: Awaited<ReturnType<typeof stockInspect>>;
	canEdit: boolean;
	organizationId: string;
	refresh: () => Promise<void>;
}) {
	const [status, setStatus] = useState("");
	const [pending, setPending] = useState(false);
	const { record, versions } = detail;
	const original = assetUrl(organizationId, record.assetId);
	return (
		<section
			className="min-w-0 space-y-4 rounded-xl border bg-card p-4"
			aria-label="Stock-media rights record"
		>
			<div>
				<h2 className="break-words font-semibold">
					{record.productIdentifier}
				</h2>
				<p className="text-sm text-muted-foreground">
					{captions[record.rights.status]} · Revision {record.revision}
				</p>
			</div>
			<a
				href={original}
				target="_blank"
				rel="noreferrer"
				className="grid justify-items-center gap-2 rounded-md border bg-muted p-2 text-sm text-primary underline"
			>
				<AssetImage
					src={original}
					alt="Registered stock original"
					className="max-h-80 max-w-full object-contain"
				/>
				Open original image
			</a>
			<dl className="space-y-2 break-words text-sm">
				<div>
					<dt className="font-medium">Image asset ID</dt>
					<dd>
						<code>{record.assetId}</code>
					</dd>
				</div>
				<div>
					<dt className="font-medium">Original SHA-256</dt>
					<dd>
						<code>{record.sourceHash}</code>
					</dd>
				</div>
				<div>
					<dt className="font-medium">Source URL</dt>
					<dd>
						<a
							className="text-primary underline"
							href={record.sourceUrl}
							rel="noreferrer"
							target="_blank"
						>
							{record.sourceUrl}
						</a>
					</dd>
				</div>
				<div>
					<dt className="font-medium">Variant evidence</dt>
					<dd className="whitespace-pre-wrap">{record.variantEvidence}</dd>
				</div>
				<div>
					<dt className="font-medium">Current rights evidence</dt>
					<dd className="whitespace-pre-wrap">{record.rights.evidence}</dd>
				</div>
			</dl>
			{canEdit ? (
				<form
					className="space-y-3 border-t pt-3"
					onSubmit={async (event) => {
						event.preventDefault();
						const form = new FormData(event.currentTarget);
						const parsed = stockReviewInput.safeParse({
							organizationId,
							id: record.id,
							expectedRevision: record.revision,
							rights: {
								status: form.get("rights"),
								evidence: form.get("evidence"),
							},
						});
						if (!parsed.success) {
							setStatus(parsed.error.issues[0].message);
							return;
						}
						setPending(true);
						setStatus("");
						try {
							const result = await stockReview({ data: parsed.data });
							if (!result.ok) {
								setStatus(result.message);
								return;
							}
							await refresh();
						} catch {
							setStatus(
								"Rights could not be saved. Reload the latest revision and try again.",
							);
						} finally {
							setPending(false);
						}
					}}
				>
					<label className="block space-y-1 text-sm font-medium">
						Rights status
						<select
							className={field}
							name="rights"
							defaultValue={record.rights.status}
						>
							{Object.entries(captions).map(([status, label]) => (
								<option value={status} key={status}>
									{label}
								</option>
							))}
						</select>
					</label>
					<label className="block space-y-1 text-sm font-medium">
						Rights evidence
						<textarea
							className={field}
							name="evidence"
							required
							rows={3}
							maxLength={3000}
							placeholder="Permission, license terms, restrictions or reason for revocation"
						/>
					</label>
					<button type="submit" className={primary} disabled={pending}>
						Save rights revision
					</button>
					{status ? (
						<p role="status" className="text-sm">
							{status}
						</p>
					) : null}
				</form>
			) : null}
			<details className="border-t pt-3 text-sm">
				<summary className="cursor-pointer font-medium">Rights history</summary>
				<ol className="mt-2 space-y-2">
					{versions.map((version) => (
						<li key={version.revision} className="rounded border p-2">
							<p className="font-medium">
								Revision {version.revision} · {captions[version.rights.status]}
							</p>
							<p className="break-words whitespace-pre-wrap">
								{version.rights.evidence}
							</p>
							<time
								dateTime={version.createdAt.toISOString()}
								className="text-xs text-muted-foreground"
							>
								{version.createdAt.toISOString().slice(0, 10)}
							</time>
						</li>
					))}
				</ol>
			</details>
		</section>
	);
}
