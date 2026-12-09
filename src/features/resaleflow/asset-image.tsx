import { useEffect, useRef, useState } from "react";

const rasterTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

export function AssetImage({
	src,
	alt,
	className,
	draggable,
}: {
	src: string;
	alt: string;
	className: string;
	draggable?: boolean;
}) {
	const [fallback, setFallback] = useState<string>();
	const [failed, setFailed] = useState(false);
	const activeFetch = useRef<AbortController | null>(null);
	useEffect(
		() => () => {
			activeFetch.current?.abort();
			if (fallback) URL.revokeObjectURL(fallback);
		},
		[fallback],
	);
	async function loadFallback() {
		if (fallback || activeFetch.current) {
			setFailed(true);
			return;
		}
		const controller = new AbortController();
		activeFetch.current = controller;
		try {
			// Vite development routing can ignore requests with image Fetch Metadata.
			const response = await fetch(src, {
				signal: AbortSignal.any([
					controller.signal,
					AbortSignal.timeout(30_000),
				]),
			});
			if (
				!response.ok ||
				!rasterTypes.has(response.headers.get("Content-Type") ?? "")
			)
				throw new Error();
			const blob = await response.blob();
			if (!controller.signal.aborted) setFallback(URL.createObjectURL(blob));
		} catch {
			if (!controller.signal.aborted) setFailed(true);
		}
	}
	if (failed)
		return (
			<span className="p-2 text-center text-xs text-muted-foreground">
				Preview unavailable
			</span>
		);
	return (
		<img
			src={fallback ?? src}
			alt={alt}
			className={className}
			loading="lazy"
			draggable={draggable}
			onError={() => void loadFallback()}
		/>
	);
}
