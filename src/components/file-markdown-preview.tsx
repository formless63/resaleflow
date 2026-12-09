import { type ViewerAdapter, ViewerProvider } from "@formless63/viewer-core";
import { MarkdownViewer } from "@formless63/viewer-markdown";
import "@formless63/viewer-core/styles.css";
import "@formless63/viewer-markdown/styles.css";
import { useEffect, useState } from "react";

const adapter: ViewerAdapter = {
	maxBytes: 256 * 1024,
	getOpenHref: () => null,
	getDownloadHref: () => null,
	fetch(url, init) {
		const endpoint = new URL(url, window.location.origin);
		if (
			endpoint.origin !== window.location.origin ||
			endpoint.username ||
			endpoint.password
		)
			return Promise.reject(
				new Error("Preview requires a same-origin attachment"),
			);
		return fetch(endpoint, {
			...init,
			credentials: "same-origin",
			redirect: "error",
			cache: "no-store",
		});
	},
};

export default function MarkdownPreview({
	url,
	name,
	size,
}: {
	url: string;
	name: string;
	size: number;
}) {
	const [placeholder, setPlaceholder] = useState<string>();
	useEffect(() => {
		// Replace every embedded URL with an inert local image. The renderer
		// applies this to links and images, so links are disabled below.
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
		const localUrl = URL.createObjectURL(
			new Blob([svg], { type: "image/svg+xml" }),
		);
		setPlaceholder(localUrl);
		return () => URL.revokeObjectURL(localUrl);
	}, []);
	if (!placeholder) return <p>Loading preview…</p>;
	return (
		<div
			onClickCapture={(event) => {
				if (event.target instanceof Element && event.target.closest("a"))
					event.preventDefault();
			}}
		>
			<ViewerProvider adapter={adapter}>
				<MarkdownViewer
					source={url}
					name={name}
					sizeBytes={size}
					transformUrl={() => placeholder}
					style={{ height: "18rem" }}
				/>
			</ViewerProvider>
		</div>
	);
}
