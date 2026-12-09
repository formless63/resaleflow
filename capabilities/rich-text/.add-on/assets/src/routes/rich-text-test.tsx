import { createFileRoute } from "@tanstack/react-router";
import { NetlibsRichTextExample } from "../integrations/rich-text/NetlibsExample";
export const Route = createFileRoute("/rich-text-test")({
	component: NetlibsRichTextExample,
});
