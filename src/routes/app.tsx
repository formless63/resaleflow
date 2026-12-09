import {
	IconBell,
	IconBuilding,
	IconClipboardList,
	IconInbox,
	IconKey,
	IconLogout,
	IconPackage,
	IconPhoto,
	IconTag,
} from "@tabler/icons-react";
import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
} from "@tanstack/react-router";
import { ThemeSelector } from "#/components/theme-selector";
import { getCurrentUser } from "#/features/projects/projects.functions";
import { authClient } from "#/lib/auth-client";
import { safeInternalRedirect } from "#/lib/safe-redirect";

export const Route = createFileRoute("/app")({
	beforeLoad: async ({ location }) => {
		const user = await getCurrentUser();
		if (!user)
			throw redirect({
				to: "/",
				search: { redirect: safeInternalRedirect(location.href) },
			});
		return { user };
	},
	component: AppShell,
});

const navigation = [
	["inbox", "Inbox", IconInbox],
	["items", "Working items", IconPackage],
	["requests", "Requests", IconClipboardList],
	["proposals", "Proposals", IconTag],
] as const;
const navStyle =
	"flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground";

function AppShell() {
	const { user } = Route.useRouteContext();
	return (
		<div className="min-h-screen bg-muted/35 text-foreground">
			<header className="sticky top-0 z-20 border-b bg-background">
				<div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
					<Link
						to="/app"
						className="flex items-center gap-2.5 text-lg font-semibold tracking-tight"
					>
						<span className="rounded-lg bg-primary p-1.5 text-primary-foreground">
							<IconPackage size={19} />
						</span>
						ResaleFlow
					</Link>
					<div className="flex items-center gap-2 sm:gap-4">
						<Link
							to="/app/notifications"
							aria-label="Notifications"
							className="rounded-lg p-2 hover:bg-accent"
						>
							<IconBell size={18} />
						</Link>
						<ThemeSelector />
						<span className="hidden truncate text-sm text-muted-foreground lg:block">
							{user.email}
						</span>
						<button
							type="button"
							aria-label="Sign out"
							className="rounded-lg p-2 hover:bg-accent"
							onClick={async () => {
								await authClient.signOut();
								window.location.assign("/");
							}}
						>
							<IconLogout size={18} />
						</button>
					</div>
				</div>
			</header>
			<div className="grid min-h-[calc(100vh-3.5rem)] grid-cols-[minmax(0,1fr)] md:grid-cols-[196px_minmax(0,1fr)]">
				<aside className="min-w-0 border-b bg-background p-3 md:border-r md:border-b-0">
					<nav
						aria-label="Workbench"
						className="grid grid-cols-2 gap-1 sm:flex md:flex-col"
					>
						{navigation.map(([view, label, Icon]) => (
							<Link
								key={view}
								to="/app/workbench/$view"
								params={{ view }}
								search={(previous) => ({
									org:
										"org" in previous && typeof previous.org === "string"
											? previous.org
											: undefined,
								})}
								className={navStyle}
								activeProps={{ className: "bg-accent text-accent-foreground" }}
							>
								<Icon size={18} /> {label}
							</Link>
						))}
						<Link
							to="/app/stock-media"
							search={(previous) => ({
								org:
									"org" in previous && typeof previous.org === "string"
										? previous.org
										: undefined,
							})}
							className={navStyle}
							activeProps={{ className: "bg-accent text-accent-foreground" }}
						>
							<IconPhoto size={18} /> Stock media
						</Link>
					</nav>
					<nav
						aria-label="Settings"
						className="mt-2 flex gap-1 border-t pt-2 md:mt-6 md:flex-col md:pt-4"
					>
						<Link
							to="/app/organizations"
							search={{ invitation: undefined }}
							className={navStyle}
						>
							<IconBuilding size={18} /> Organizations
						</Link>
						<Link to="/app/api-keys" className={navStyle}>
							<IconKey size={18} /> API keys
						</Link>
					</nav>
				</aside>
				<main className="mx-auto w-full min-w-0 max-w-[1600px] p-4 sm:p-6 lg:px-9 lg:py-7">
					<Outlet />
				</main>
			</div>
		</div>
	);
}
