---
name: resaleflow-handoff
description: Discover assigned ResaleFlow work, claim a lease, checkpoint and return results for review.
---

Read [OPERATIONS](../../../docs/RESALEFLOW-OPERATIONS.md) for authentication, exit codes and examples. Run `bun run resaleflow pending` to discover agent-assigned work. Inspect the request and its source records. Only claim agent-assigned requests, with the displayed revision. Keep the lease ID and latest revision private within the session. Refresh with a checkpoint before expiry. If a lease expires, inspect the current record and recover the checkpoint before claiming again.

Use an ignored, private scratch directory. Upload vetted artifacts through the CLI and leave a result with exact links, evidence and outstanding questions. Check for new notes before reporting. Human review closes a submission or reopens the original request with feedback. Processing inventory normally changes application records through the CLI rather than source files.
