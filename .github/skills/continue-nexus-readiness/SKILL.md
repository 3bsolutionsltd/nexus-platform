---
name: continue-nexus-readiness
description: "Continue one verified Nexus Platform production-readiness slice and update the roadmap handoff"
argument-hint: "Optional focus area, such as webhooks, distributed rate limiting, deployment, or worker certification"
user-invocable: true
disable-model-invocation: true
---

Use the `nexus-production-readiness` skill for this task.

Work in `C:\Users\DELL\nexus-platform` and preserve the boundary with `C:\Users\DELL\nexus-canon`.

Read:
- `docs/production-readiness-roadmap.md`
- `docs/next-session-handoff.md`
- the nearest source module and focused tests for the selected slice

Select the highest-priority unchecked capability that has a concrete local implementation and validation path, unless the user supplied a narrower focus. Classify unchecked capabilities as locally actionable, mixed local/deployment, or deployment-blocked. Prioritize locally actionable work, then mixed work with a useful local increment; defer deployment-blocked work until the required environment or evidence is available. Implement one small, complete increment. Before editing, identify the controlling code path, one falsifiable hypothesis, and one focused validation check.

After editing:
- add focused tests;
- run the narrow test immediately;
- run `npm run check`, `npm test`, and `npm run test:postgres` when applicable;
- run certification, release, and audit checks when the slice affects release readiness;
- update the roadmap, handoff, and production-readiness checklist with verified counts, migrations, completed behavior, and explicit remaining limitations. Update the checklist only after the focused and full validation pass, and keep distributed or production-grade items unchecked without deployment evidence.

Do not claim distributed or production-grade completion for in-process behavior alone. Do not commit secrets, generated data, or unrelated refactors.

When no unchecked item is locally actionable, report the blocking prerequisite and stop at a concrete preparation task rather than repeating local contract hardening under a managed or distributed checklist item.
