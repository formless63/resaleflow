import { lazy, Suspense, useRef, useState } from "react";
import { z } from "zod";

const PdfPane = lazy(async () => ({
	default: (await import("./pdf-preview")).PdfPane,
}));
const readout = z.object({
	text: z.string().max(160_000),
	reader: z.object({
		name: z.string().max(80),
		version: z.string().max(120).optional(),
	}),
});
const reportSchema = z
	.object({
		source: z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) }),
		kind: z.literal("pdf"),
		pages: z
			.array(
				readout.extend({
					page: z.int().min(1).max(20_000),
					warning: z.string().max(1000).nullish(),
					ocrComparison: z
						.object({
							status: z.enum(["available", "failed", "unavailable"]),
							candidate: readout.optional(),
							ocrOnlyDistinctTokens: z.int().nonnegative().optional(),
						})
						.optional(),
				}),
			)
			.min(1)
			.max(25),
	})
	.refine(
		({ pages }) =>
			new Set(pages.map((page) => page.page)).size === pages.length,
	);
type Report = z.output<typeof reportSchema>;

export function DocumentSourceReview({
	source,
	name,
	bytes,
	sha256,
}: {
	source: string;
	name: string;
	bytes: number;
	sha256: string;
}) {
	const [open, setOpen] = useState(false);
	const [report, setReport] = useState<Report>();
	const [pageNumber, setPageNumber] = useState(1);
	const [error, setError] = useState("");
	const inputSequence = useRef(0);
	const page = report?.pages.find((candidate) => candidate.page === pageNumber);

	return (
		<section
			className="mt-3 grid min-w-0 gap-3 rounded-lg border bg-card p-3"
			aria-label="Document source review"
		>
			<button
				type="button"
				className="justify-self-start rounded-md border px-3 py-1.5 text-sm"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{open ? "Close source comparison" : "Compare PDF and extraction"}
			</button>
			{open && (
				<div className="grid min-w-0 gap-4 xl:grid-cols-2">
					<div
						className="min-w-0 overflow-hidden rounded-md border"
					>
						<Suspense
							fallback={
								<p role="status" className="p-3 text-sm">
									Loading original PDF…
								</p>
							}
						>
							<PdfPane source={source} name={name} sizeBytes={bytes} />
						</Suspense>
					</div>
					<div className="grid min-w-0 content-start gap-2">
						<label className="grid gap-1 text-sm font-medium">
							Toolbox extraction report
							<input
								aria-label="Toolbox extraction report"
								type="file"
								accept=".json,application/json"
								className="max-w-full text-sm"
								onChange={async (event) => {
									const file = event.currentTarget.files?.[0];
									const sequence = ++inputSequence.current;
									setReport(undefined);
									setError("");
									if (!file) return;
									try {
										if (file.size > 2_000_000)
											throw new Error("Use a report under 2 MB.");
										const parsed = reportSchema.safeParse(
											JSON.parse(await file.text()),
										);
										if (sequence !== inputSequence.current) return;
										if (!parsed.success)
											throw new Error(
												"Choose a Toolbox PDF report with page evidence.",
											);
										if (parsed.data.source.sha256 !== sha256)
											throw new Error(
												"This report belongs to a different source. Its SHA-256 does not match the selected PDF.",
											);
										setReport(parsed.data);
										setPageNumber(parsed.data.pages[0].page);
									} catch (failure) {
										if (sequence === inputSequence.current)
											setError(
												failure instanceof SyntaxError
													? "Choose a valid JSON report."
													: failure instanceof Error
														? failure.message
														: "The report could not be read.",
											);
									}
								}}
							/>
						</label>
						{error && (
							<p role="alert" className="text-sm text-destructive">
								{error}
							</p>
						)}
						{report && page && (
							<>
								<label className="grid gap-1 text-sm">
									Extraction page
									<select
										className="rounded-md border bg-background px-2 py-1"
										value={pageNumber}
										onChange={(event) =>
											setPageNumber(Number(event.currentTarget.value))
										}
									>
										{report.pages.map(({ page }) => (
											<option key={page} value={page}>
												Page {page}
											</option>
										))}
									</select>
								</label>
								{page.warning && (
									<p className="text-sm text-muted-foreground">
										{page.warning}
									</p>
								)}
								<Readout
									label={
										page.reader.name === "tesseract"
											? "Scanned page OCR"
											: "Native PDF text"
									}
									value={page}
								/>
								{page.ocrComparison?.candidate ? (
									<Readout
										label="OCR comparison"
										value={page.ocrComparison.candidate}
									/>
								) : (
									page.ocrComparison && (
										<p role="status" className="text-sm">
											OCR comparison {page.ocrComparison.status}.
										</p>
									)
								)}
							</>
						)}
					</div>
				</div>
			)}
		</section>
	);
}

function Readout({
	label,
	value,
}: {
	label: string;
	value: z.output<typeof readout>;
}) {
	return (
		<div className="min-w-0 rounded-md border p-2">
			<h4 className="text-sm font-semibold">{label}</h4>
			<p className="text-xs text-muted-foreground">
				{value.reader.name} {value.reader.version}
			</p>
			<pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words text-xs">
				{value.text || "No text extracted."}
			</pre>
		</div>
	);
}
