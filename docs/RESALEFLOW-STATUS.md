# ResaleFlow implementation ledger

Planning baseline `6a22d7658887b8fd9c238123306e8783eac5da877d9729be2fca30c36d180008` from `formless63/resaleflow-plan`. The implementation mandate confirms the companion ownership direction. See [effective requirements](RESALEFLOW-SPEC.md).

| Slice | Depends on | Acceptance before marking complete | State |
| --- | --- | --- | --- |
| A. Foundation | Starter baseline | Profile verifies, protected workbench and machine auth accessible, migrations clean, GUI and CLI share real operations | In progress |
| B. Intake and requests | A | Mixed photo/document upload, private immutable originals, duplicate replay, queue assignment and claim/finish/revision through UI and CLI | In progress |
| C. Document processing and working items | B | Structured invoice fixture retains sources, checks totals and allocates exact provisional costs. Manual links and receipt evidence prevent duplicate or assumed stock | In progress |
| D. Identification and research | C | Exact identifiers and partial Netlibs import, reproducible packet, source citations, distinctly labeled asking and completed-sale evidence | In progress |
| E. Image studio | B, C | Contact sheet, ordered originals and derivatives, reproducible image operations and clear rights evidence | In progress |
| F. Listing proposals | C–E | Review edits, exact revision approval, blocked unresolved rights, visible estimates/unknowns | Pending |
| G. Package and delivery | F | Validated portable bundle with hashes, idempotent synthetic receiver and visible conflict status | Pending |
| H. Release qualification | A–G | Clean build/migrations, isolated browser and CLI flows, scoped security and failure tests, deployment runbook | Pending |

Record exact commands, versions, fixture outcomes, baseline failures and unresolved gates here as each slice lands.

## First workbench checkpoint

The organization-scoped workbench, private S3/RustFS ingestion, working item revisions, request lease and review, invoice and research evidence, proposals, exact approval snapshots, and portable JSON/ZIP export are implemented. The workbench retains all 29 starter capabilities and hides unrelated demo surfaces from its navigation. Member access is read-only. Organization owners and administrators can write. Human sessions alone can review and authorize delivery. The operational CLI uses the existing Better Auth API-key system and never starts an agent.

The mixed-intake Chromium journey passed on loopback with PostgreSQL 18.7, RustFS 1.0.0, and Mailpit 1.33.1. It exercised passwordless login, real immutable file uploads and retrieval, hash replay, cross-organization denial, operator and two CLI sessions, stale writes, exact-revision approval, and ZIP member hash checks. Browser screenshots are in `docs/screenshots/`. The production Node 26.13.1 build, TypeScript and focused workbench/OpenAPI tests pass. Browser qualification of invoice/research workflows and durable delivery continues. See the later verification entries for final results.

The standalone production Loxep transport passed a real synthetic loopback receiver fixture covering digest validation, replay after a dropped response, conflict, unsafe destination and redirect refusal. Durable attempt state, a revision preview and manual retries are wired in the application. Live receiving, marketplace publishing, and background delivery scheduling are outside the verified result. See [receiver requirements](RESALEFLOW-LOXEP.md).

Local commands, provider configuration and operating limits are in [Deployment](RESALEFLOW-DEPLOYMENT.md), [CLI operations](RESALEFLOW-OPERATIONS.md) and [Toolbox](RESALEFLOW-TOOLS.md). Python document and image smoke fixtures exercised seven groups with task-local Tesseract 5.5.0, and six with the optional OCR executable absent. No external model or marketplace provider is required.
