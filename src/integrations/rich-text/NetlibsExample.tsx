import type { EditorDocument } from "@formless63/editor-core";
import { RenderDocument } from "@formless63/editor-renderer";
import "@formless63/editor-renderer/styles.css";
import "@formless63/editor-react/styles.css";
import { ClientOnly } from "@tanstack/react-router";
import { lazy, Suspense, useRef, useState } from "react";

const Editor = lazy(async () => ({
	default: (await import("@formless63/editor-react")).RichTextEditor,
}));
const initial: EditorDocument = {
	type: "doc",
	content: [
		{ type: "paragraph", content: [{ type: "text", text: "Hello rich text" }] },
	],
};

export function NetlibsRichTextExample() {
	const version = useRef(0);
	const [saved, setSaved] = useState(initial);
	const [draft, setDraft] = useState(initial);
	return (
		<main className="space-y-4 p-6">
			<h1>Rich text example</h1>
			<section aria-label="Preview">
				<RenderDocument document={draft} />
			</section>
			<section aria-label="Editor">
				<ClientOnly fallback={<p>Loading editor…</p>}>
					<Suspense fallback={<p>Loading editor…</p>}>
						<Editor
							documentId="example"
							initialContent={initial}
							version={0}
							onContentChange={setDraft}
							onSave={async ({ content, expectedVersion }) => {
								if (expectedVersion !== version.current)
									throw Object.assign(new Error("Document changed"), {
										code: "VERSION_CONFLICT",
									});
								version.current += 1;
								setSaved(content);
								return { version: version.current };
							}}
						/>
					</Suspense>
				</ClientOnly>
			</section>
			<output aria-label="Saved document">{JSON.stringify(saved)}</output>
		</main>
	);
}
