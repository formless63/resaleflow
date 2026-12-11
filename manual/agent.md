# Work with an external coding agent

Start an existing coding-agent session in the ResaleFlow checkout. ResaleFlow provides the Inbox, requests, tools and result storage. Agents run in the external session. For the first exercise, ask the agent to describe one synthetic photo and cite its asset UUID.

## Operator walkthrough

1. In **Requests**, click **New request**. Enter **Request title** `Read the training meter label` and **Instructions** `Identify visible model text. Cite the source asset ID. List anything uncertain.`
2. Choose **Agent** under **Assign to** and enter the UUID in **Related batch ID (optional)**. The batch detail displays its UUID under its title. Link the item too if already created. Click **Create request**.
3. In **API keys**, click **New key**. Grant **Read workbench** for discovery. Add **Change workbench** to allow claiming, checkpointing and submission if the key's user is currently an organization owner or administrator. Use a separate attributable key per simultaneous agent. Copy the key when shown and put it in your local secret manager or shell environment.
4. Ask the coding agent to run `bun run resaleflow pending`, inspect the assigned request and related records, and claim only the intended work. A claim has a 15-minute lease. Checkpoints extend it. Work that loses its lease can be reclaimed with its last checkpoint.
5. After submission, open the request. Review the result, enter a **Review note**, and click **Accept result** or **Request revision**. A revision returns the task to the queue while retaining previous submissions. Recheck the request after refresh when an agent works concurrently.

Optionally assign a request to a named human. Leave the task scope and expected deliverable in **Instructions** so another session can pick it up.

## Agent startup

Use the exact deployment origin and select the workspace reported by the CLI. Supply the API key via a secret manager or environment. Keep screenshots, assets, outputs and evidence in the ignored `.resaleflow/` workspace. PostgreSQL and private object storage hold the authoritative records.

```bash
export RESALEFLOW_URL=http://192.168.1.227:3130
# Supply RESALEFLOW_API_KEY through your private environment.
bun run resaleflow workspaces
export RESALEFLOW_ORG='<organization-id>'
bun run resaleflow doctor
bun run resaleflow pending
bun run resaleflow tools
```

A useful prompt is “Use the ResaleFlow handoff skill to discover and claim the training-meter request. Keep sources private, work from CLI tools, checkpoint once the photo is inspected, and submit evidence references and unresolved questions.” Use the [API and CLI reference](reference/api.md) for sample request bodies and exit codes.
