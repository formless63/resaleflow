# ResaleFlow workbench design

Use the **ResaleFlow** semantic theme, a restrained sage accent over neutral, lightly cool surfaces. The token source is derived from `appearance/default-theme.json`. The generated CSS remains owned by the starter appearance generator. System typography keeps previews consistent without network fonts. Support Light, Dark and System, with System as the default and existing preference persistence.

Use the package icon with the ResaleFlow wordmark. Put navigation and account controls in the authenticated shell. Prioritize Inbox, Working items, Proposals and Requests. Research and image work should remain close to the item and its evidence until each warrants a dedicated view. Offer tools and diagnostic links when the corresponding operations exist.

Use a compact desktop list and review surfaces, with readable stacking and touch-sized actions on phones. Keep primary upload and proposal review actions visible. Show state and provenance in text, including original versus derivative, actual versus stock, assertions versus evidence, unknown values, rights status, and the exact revision being reviewed. Favor native inputs and existing starter components, labeled groups, visible keyboard focus, restrained interaction feedback and semantic theme tokens.

Use synthetic merchandise and documents for screenshots and visual checks. Verify contrast and keyboard paths during browser qualification. Palette changes and layout refinements are reversible.

The [desktop light](screenshots/landing-desktop.png) and [mobile dark](screenshots/landing-mobile.png) screenshots show the public entry point without local email enabled. Both sizes keep sign-in within the first screen. The starter's TanStack developer controls are opt-in via `VITE_APP_DEVTOOLS=true` during Vite development.
