import "@tanstack/react-start/server-only";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { humanActor } from "./http.server";

export async function workbenchSessionActor() {
	setResponseHeader("Cache-Control", "private, no-store");
	setResponseHeader("Vary", "Cookie");
	return humanActor(getRequestHeaders());
}
