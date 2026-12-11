# How ResaleFlow works

| Record | What it keeps |
| --- | --- |
| Intake batch | Instructions, links, immutable original file references and revisioned grouping |
| Working item | Product identity, quantity, receipt observations, source asset links and invoice allocations |
| Document and research evidence | Source IDs and hashes, reviewed invoice results, exact item-revision research packets and partial or complete submissions |
| Media asset | Original bytes or a separate derivative with its original reference and reproducible recipe. Stock rights have their own revisions. |
| Work request | Assignment, current revision, claim lease, checkpoints, submission and human review history |
| Listing proposal | Editable listing data and ordered images. Human approval freezes the exact item, proposal and referenced evidence. |
| Package and delivery | Portable ZIP or JSON for an approved revision. Optional destination records track delivery attempts. |

The GUI, machine API and CLI operate on authenticated organization records. An external coding agent can work in a private scratch directory. PostgreSQL stores workbench records and the pg-boss queue. Private S3-compatible object storage keeps source and derivative bytes. Deduplication works within organization scope. Preserved originals allow evidence review after edits.

The application uses TanStack Start and React, passwordless Better Auth, and Drizzle migrations. The optional Python toolbox processes documents and images. The optional Chromium runner serves explicitly collected public responses to a container with network access disabled. These tools are separate from the application core.

## Responsibility for a listing

**ResaleFlow** owns evidence, preparation, estimates, review and the portable handoff. **Loxep** owns authoritative acquisitions and inventory, eventual listing drafts and publishing, orders, fulfillment and accounting. There is no automatic marketplace publication from the workbench.

## Run a private instance

Use Node 26 and the repository-pinned Bun for development. For self-hosting, the checkout provides an application container, PostgreSQL, an independent worker and explicit database and Jobs migration commands. Configure a private S3-compatible bucket, exact `APP_BASE_URL` and passwordless sign-in. The optional development profiles provide RustFS and Mailpit for a disposable fixture.

Start with the [deployment guide](https://github.com/formless63/resaleflow/blob/work/resaleflow-research-operations/docs/RESALEFLOW-DEPLOYMENT.md). It lists commands and environment variables for development and Compose. Use private HTTPS for real uploads. Back up PostgreSQL and the matching object storage recovery point together, then verify restore in a separate environment. Consult the [implementation status](https://github.com/formless63/resaleflow/blob/work/resaleflow-research-operations/docs/RESALEFLOW-STATUS.md) for the active verification and limitations.

## Maintain this manual

The manual is Markdown with MkDocs and a separate locked development environment. Run these commands from the repository root.

```bash
uv run --project manual/build --locked mkdocs build --strict
uv run --project manual/build --locked mkdocs serve --dev-addr 0.0.0.0:3137
```

The build writes static files to the ignored `.resaleflow/manual-site/` directory. When serving on the current workstation, open [LAN docs on port 3137](http://192.168.1.227:3137). The documentation build is independent of the workbench and requires no application credentials. Serve the generated directory for a persistent static deployment. Use verified synthetic screenshots and examples under source control. Update `mkdocs.yml` navigation when adding or moving pages and run the strict build before pushing.
