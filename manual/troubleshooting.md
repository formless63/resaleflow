# Troubleshooting

| Symptom | What to check |
| --- | --- |
| No sign-in email | On the LAN fixture, look for the exact recipient in [Mailpit](http://192.168.1.227:3135). In a hosted environment, check delivery to your own inbox. Request a fresh single-use link if one expired. Open it using the origin that issued it. |
| Empty Inbox or unavailable write controls | Check the **Organization** selector. Use **Manage organizations** to create or join one. Workbench edits generally need an organization owner or administrator. |
| Upload is too large | A workbench file is limited to 16 MiB and a batch to 240 files. Keep original evidence private and choose smaller individual batches. Prepare a derivative when a listing image exceeds the export bounds. |
| Regroup reports a conflict | Someone saved a newer batch grouping revision. Reload the batch, review its current labels and apply the intended group again. |
| PDF report has a SHA-256 mismatch | Choose the report from the exact original PDF. A different edition, scan or manually modified copy requires a new report. Reports must be JSON and under 2 MB for browser comparison. |
| Invoice review will not submit | Check that its source UUID and digest refer to the file selected in **Acquisition document**. Review JSON is a separate mapped artifact from a Toolbox extraction report. |
| Image preview is unavailable | Render with a supported single-frame image and an enabled toolbox. HEIC requires the optional decoder. If the two renderer slots are busy, wait briefly and retry. |
| Queue option is missing | Background saves require the configured durable flag, Jobs schema, active worker and the optional toolbox in the execution environment. On the LAN fixture use the immediate save controls. |
| Background run fails | Open the retained run in **Background batch saves** using its run ID from the same batch and submitting account. Retry eligible failed entries. If a renderer change gives different bytes, generate and review a new preview. |
| Approval button cannot be used | Read **Readiness**. Typical blockers are missing receipt evidence, category or condition evidence, an unresolved question, or missing rights. Check organization role and refresh stale item or proposal revisions. |
| An agent gets a credential or lease error | Check the exact `RESALEFLOW_URL`, `RESALEFLOW_ORG` and key grants. Reinspect the request for its current revision and lease. Keep the key value out of logs. |
| Delivery panel is absent | Use **Listing ZIP**. Connected delivery needs a configured Loxep receiver and organization. |

## Check the application from its host

Use `/api/health` for app and database readiness. Use `bun run storage:check` with the same server environment to check private bucket access, and `bun run jobs:doctor` for queue setup. Run `./scripts/resaleflow-tools doctor` for the optional local document or image environment. The [API and CLI reference](reference/api.md) covers machine-access diagnostics.
