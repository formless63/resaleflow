# Repository Guidance

This repository is a personal TanStack Start full-stack starter.

## Core constraints
- Use Bun for package management and scripts and strict TypeScript.
- Prefer stable dependencies and official TanStack Start integrations.
- Keep server behavior in TanStack server functions/routes; do not add a general-purpose server framework.
- Use PostgreSQL/Drizzle migrations and Better Auth without passwords.
- Use Tailwind CSS 4, shadcn conventions, Base UI when appropriate, and Tabler Icons.
- Keep deployment provider-neutral and secrets out of Git.

## Working style
Inspect existing patterns, make coherent changes, run affected checks, fix regressions, and rerun checks. Ordinary non-destructive tests need no approval. Never test against production.

## Progressive context
Read only what matches the work: `.agents/context/architecture.md` for boundaries, `.agents/context/stack.md` for integrations, `.agents/context/commands.md` for verification, and a matching `.agents/skills/*/SKILL.md` for the defined workflows.

## Reusable capabilities
Reusable capabilities and their relationships are tracked in `ROADMAP.md` and `capabilities/catalog.json`; reference-app enablement is separate from generated-consumer defaults. Before installing, removing, creating, or changing capability dependencies, use the capability-change skill. Hard dependencies must be explicit and must not form cycles.

Downstream initialization uses `.agents/skills/project-onboarding/SKILL.md`; Search maintenance uses `.agents/skills/search-change/SKILL.md`; preserve domain authorization, exact PostgreSQL FTS/rank/cursor semantics and applied migration history. Appearance changes use `.agents/skills/appearance-change/SKILL.md`. Review existing materials and approved plans before customization. These workflows are baseline tooling, not capabilities.

Identity policy maintenance uses `.agents/skills/identity-policy-change/SKILL.md`; preserve native dispatch/owner invariants, exact-scope transaction locks, fixed flag cohorts and retained migration history.

## ResaleFlow
- Read `docs/RESALEFLOW-SPEC.md` and `docs/RESALEFLOW-STATUS.md` for the product boundary, planning pin and verified implementation state.
- For merchandise operations, follow `docs/RESALEFLOW-OPERATIONS.md` and the four ResaleFlow operational skills. Keep original evidence and private scratch files out of Git. Use app operations for writes.
- Local tooling expects Node 26 and Bun. The pinned Python toolbox is optional. Run `./scripts/resaleflow-tools doctor` before relying on local document or image processing.
