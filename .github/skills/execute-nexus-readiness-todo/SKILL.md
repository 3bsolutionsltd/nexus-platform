---
name: execute-nexus-readiness-todo
description: "Execute the Nexus readiness todo list one verified item at a time"
argument-hint: "Optional item number or focus, such as release pinning or role resolution"
user-invocable: true
disable-model-invocation: true
---

Use the `nexus-production-readiness` skill for this task.

Work in `C:\Users\DELL\nexus-platform` and preserve the boundary with `C:\Users\DELL\nexus-canon`.

Execute the current Nexus production-readiness todo list sequentially. The tracked sequence is:

1. Define the Canon release version bump.
2. Publish and pin the Canon release.
3. Verify the current permission regression baseline.
4. Define the runtime role-claim contract.
5. Define role assignment and scope rules.
6. Decide Digital Worker global authority.
7. Implement runtime role resolution.
8. Add fail-closed role tests.
9. Validate provider and deployment claims.
10. Update readiness evidence and handoff.

If the user supplies an item number or narrower focus, work only on that item. Otherwise select the first incomplete item. Never work on multiple todo items in one pass unless the next item is an unavoidable validation or bookkeeping consequence of the active item.

Before editing:
- Read the current todo state, `docs/production-readiness-roadmap.md`, `docs/next-session-handoff.md`, and `docs/production-readiness-checklist.md`.
- Read the nearest source module, contract, configuration, and focused tests for the active item.
- State one falsifiable local hypothesis about the controlling behavior and one focused check that could disconfirm it.
- Inspect existing changes and do not revert unrelated user work.

For every item:
- Mark only the active item as in progress.
- Make the smallest change that completes or clarifies that item.
- Preserve existing public APIs and explicit-permission behavior unless role resolution has been explicitly approved and its claim contract is defined.
- Validate immediately with the narrowest executable check available before broadening scope.
- Add or update focused tests when behavior changes.
- Mark the item complete only when its acceptance evidence passes. If blocked, leave it in progress and record the exact blocker and next decision.

Authorization-specific rules:
- Treat the Canon role catalog as policy definition, not proof of runtime role resolution.
- Keep runtime authorization fail-closed and continue requiring explicit verified permissions until the role-claim contract is approved.
- Before implementing role resolution, define the authoritative role claim, tenant assignment model, principal-type compatibility, scope rules, unknown-role behavior, conflict handling, and delegation semantics.
- Explicitly decide whether a Digital Worker may hold global token-revocation authority; do not infer this from existing tests alone.
- Test unknown roles, principal mismatch, scope mismatch, conflicting roles, missing assignments, and unauthorized global permissions.

Release and validation rules:
- A Canon schema/governance addition requires a coordinated Canon version bump and runtime pin update before claiming release readiness.
- Validate the Canon release source, `NEXUS_CANON_RELEASE` pins, Compose, CI, Kubernetes configuration, and runtime release checks together.
- Run focused tests first, then `npm run check`, `npm test`, `npm run test:postgres`, certification, release checks, and high-severity audit when applicable.
- Do not claim distributed, external-provider, high-availability, managed-deployment, or production-grade completion from local or in-process evidence alone.
- Update roadmap, handoff, and checklist only with verified results, exact test counts, migration facts, release versions, and explicit remaining limitations.
- Do not commit secrets, generated data, unrelated refactors, or git history changes.

At the end, report the active item, files changed, validation commands and outcomes, remaining blocker or next item, and the updated todo state.
