# Rich Text capability

Rich Text uses the published netlibs document model, renderer and editor. The example server-renders a read-only preview and loads the interactive editor on the client. Edits update the preview and save through a version-checked callback. The reference callback stores data in memory; replace it with your application’s persistence and authorization. Use the editor core’s validation and versioned document format at the persistence boundary.

The capability has no hard dependency on another starter add-on. The built-in viewer registry and Mermaid support are available through the editor; file uploads and document links require application-owned callbacks and a resolver. The reference app supplies neither file upload nor remote document resolution.

Run `bun run rich-text:typecheck` and `bun run rich-text:unit` for the starter fixtures. `bun run rich-text:browser` checks Chromium hydration, editing, live preview and save. `bun run add-ons:test rich-text` verifies a clean install, the browser fixture, build and removal.

To remove it, delete the reference route and Rich Text sources, then remove the editor packages, Mermaid and client optimizer entries where unused. Preserve any downstream data and migrations.
