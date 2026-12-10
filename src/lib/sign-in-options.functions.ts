import { createServerFn } from "@tanstack/react-start";

export const getSignInOptions = createServerFn({ method: "GET" }).handler(
	async () => {
		const { env } = await import("#/env");
		return {
			magicLink: env.MAGIC_LINK_ENABLED === "true",
		};
	},
);
