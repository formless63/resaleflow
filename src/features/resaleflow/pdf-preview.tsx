import { configurePdf, PdfViewer } from "@formless63/viewer-pdf";
import PdfWorker from "@formless63/viewer-pdf/worker?worker";
import "@formless63/viewer-core/styles.css";
import { useEffect, useRef } from "react";

configurePdf({ createWorker: () => new PdfWorker() });

export function PdfPane({
	source,
	name,
	sizeBytes,
}: {
	source: string;
	name: string;
	sizeBytes: number;
}) {
	return (
		<PdfViewer
			mode="canvas"
			source={source}
			name={name}
			contentType="application/pdf"
			sizeBytes={sizeBytes}
			style={{ height: "min(70dvh, 46rem)" }}
		/>
	);
}

export default function PdfPreview({
	source,
	name,
	sizeBytes,
	onClose,
}: {
	source: string;
	name: string;
	sizeBytes: number;
	onClose: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		if (dialog.current && !dialog.current.open) dialog.current.showModal();
	}, []);
	return (
		<dialog
			ref={dialog}
			onClose={onClose}
			aria-label={`PDF preview of ${name}`}
			className="fixed inset-0 m-auto w-[min(calc(100vw-1.5rem),56rem)] overflow-hidden rounded-xl border bg-card p-0 text-card-foreground backdrop:bg-black/65"
		>
			<div className="flex items-center justify-between gap-3 border-b p-3">
				<h3 className="min-w-0 truncate text-sm font-semibold">{name}</h3>
				<button
					type="button"
					onClick={() => dialog.current?.close()}
					className="shrink-0 rounded-lg border px-3 py-1.5 text-sm hover:bg-accent"
				>
					Close preview
				</button>
			</div>
			<PdfPane source={source} name={name} sizeBytes={sizeBytes} />
		</dialog>
	);
}
