import {
	IconArrowRight,
	IconBrandGithub,
	IconInbox,
	IconListCheck,
	IconPackage,
	IconTag,
} from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { ThemeSelector } from "#/components/theme-selector";
import { authClient } from "#/lib/auth-client";
import { safeInternalRedirect } from "#/lib/safe-redirect";
import { getSignInOptions } from "#/lib/sign-in-options.functions";

export const Route = createFileRoute("/")({
	validateSearch: z.object({ redirect: z.string().optional() }),
	loader: () => getSignInOptions(),
	component: Landing,
});

const providerButtonClass =
	"flex w-full items-center justify-center gap-2 rounded-md border bg-background px-4 py-2 text-sm font-medium hover:bg-accent disabled:opacity-60";

const workflow = [
	{
		icon: IconInbox,
		title: "Collect",
		description: "Start with merchandise photos and acquisition documents.",
	},
	{
		icon: IconListCheck,
		title: "Review",
		description: "Work through requests, evidence and open questions.",
	},
	{
		icon: IconTag,
		title: "Prepare",
		description: "Review the details needed for a listing proposal.",
	},
];

function Landing() {
	const { data: session, isPending } = authClient.useSession();
	const { redirect } = Route.useSearch();
	const { magicLink } = Route.useLoaderData();
	const callbackURL = safeInternalRedirect(redirect, "/app");
	const [email, setEmail] = useState("");
	const [status, setStatus] = useState("");
	const [pending, setPending] = useState(false);

	async function signIn(provider: "github" | "oidc") {
		setStatus("");
		setPending(true);
		try {
			const { error } = await authClient.signIn.social({
				provider,
				callbackURL,
			});
			if (error) setStatus("Sign-in is unavailable through this provider.");
		} catch {
			setStatus("Sign-in is unavailable through this provider.");
		} finally {
			setPending(false);
		}
	}

	async function requestEmailLink() {
		setStatus("");
		setPending(true);
		try {
			const { error } = await authClient.signIn.magicLink({
				email,
				callbackURL,
			});
			setStatus(
				error
					? "The sign-in link could not be sent."
					: "Check your email for a sign-in link.",
			);
		} catch {
			setStatus("The sign-in link could not be sent.");
		} finally {
			setPending(false);
		}
	}

	return (
		<main className="min-h-screen bg-background text-foreground">
			<header className="border-b bg-card">
				<div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
					<div className="flex items-center gap-3 font-semibold tracking-tight">
						<span className="grid size-9 place-items-center rounded-md bg-primary text-primary-foreground">
							<IconPackage size={20} aria-hidden="true" />
						</span>
						ResaleFlow
					</div>
					<ThemeSelector />
				</div>
			</header>
			<div className="mx-auto grid max-w-6xl gap-10 px-6 py-12 md:py-20 lg:grid-cols-[1fr_24rem] lg:gap-20">
				<section aria-labelledby="landing-title">
					<h1
						id="landing-title"
						className="max-w-[16ch] text-4xl font-semibold tracking-tight sm:text-6xl"
					>
						Resale workbench
					</h1>
					<p className="mt-5 max-w-lg text-lg text-muted-foreground">
						Bring merchandise photos, invoices and notes together. Review the
						evidence and prepare listing proposals in one workspace.
					</p>
					<ul className="mt-9 hidden divide-y rounded-lg border bg-card md:block">
						{workflow.map(({ icon: Icon, title, description }) => (
							<li key={title} className="flex items-center gap-4 px-4 py-4">
								<span className="grid size-9 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground">
									<Icon size={19} aria-hidden="true" />
								</span>
								<div>
									<p className="font-medium">{title}</p>
									<p className="text-sm text-muted-foreground">{description}</p>
								</div>
							</li>
						))}
					</ul>
				</section>
				<section
					aria-labelledby="sign-in-title"
					className="self-start rounded-xl border bg-card p-6 shadow-sm"
				>
					<h2 id="sign-in-title" className="text-xl font-semibold">
						{session ? "Your workspace" : "Sign in"}
					</h2>
					{isPending ? (
						<p role="status" className="mt-4 text-sm text-muted-foreground">
							Checking your session…
						</p>
					) : session ? (
						<Link
							className="mt-4 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
							to="/app"
						>
							Open workbench <IconArrowRight size={17} aria-hidden="true" />
						</Link>
					) : (
						<div className="mt-5 space-y-3">
							{magicLink ? (
								<form
									className="space-y-3 border-b pb-5"
									onSubmit={(event) => {
										event.preventDefault();
										void requestEmailLink();
									}}
								>
									<label className="block text-sm font-medium" htmlFor="email">
										Email address
									</label>
									<input
										className="w-full rounded-md border bg-background px-3 py-2 text-sm"
										id="email"
										name="email"
										type="email"
										required
										maxLength={254}
										autoComplete="email"
										value={email}
										onChange={(event) => setEmail(event.currentTarget.value)}
									/>
									<button
										type="submit"
										className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
										disabled={pending}
									>
										Email a sign-in link
									</button>
								</form>
							) : null}
							<button
								type="button"
								className={providerButtonClass}
								disabled={pending}
								onClick={() => void signIn("github")}
							>
								<IconBrandGithub size={17} aria-hidden="true" />
								Continue with GitHub
							</button>
							<button
								type="button"
								className={providerButtonClass}
								disabled={pending}
								onClick={() => void signIn("oidc")}
							>
								Continue with OIDC
							</button>
							{status ? (
								<p role="status" className="text-sm text-muted-foreground">
									{status}
								</p>
							) : null}
						</div>
					)}
				</section>
			</div>
		</main>
	);
}
