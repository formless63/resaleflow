import { useEffect, useState } from "react";
import type { StudioRequest } from "./image-studio-contracts";

export function useObjectUrl(blob: Blob | undefined) {
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (!blob) {
			setUrl(undefined);
			return;
		}
		const source = URL.createObjectURL(blob);
		setUrl(source);
		return () => URL.revokeObjectURL(source);
	}, [blob]);
	return url;
}

export async function requestStudio(body: StudioRequest, signal: AbortSignal) {
	const send = () =>
		fetch("/api/resaleflow/image-studio", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
			signal,
		});
	let response = await send();
	if (body.action === "original") {
		for (const delay of [150, 500, 1200]) {
			if (response.status !== 429) break;
			await response.body?.cancel();
			await new Promise((resolve) => setTimeout(resolve, delay));
			signal.throwIfAborted();
			response = await send();
		}
	}
	if (response.ok) return response;
	const result = await response.json().catch(() => ({}));
	throw new Error(
		result.error?.message ?? "The studio could not process that image.",
	);
}
