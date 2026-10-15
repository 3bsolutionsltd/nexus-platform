# AMIS Digital Registrar Certification

The AMIS Digital Registrar is the first certified representative worker in the
runtime reference implementation.

Run the certification check from `nexus-platform`:

```powershell
npm run certify:amis
```

The check proves standard enrollment completion, low-confidence human
escalation, and rejection of a conflicting tenant header under production-style
JWT claims and authorization registry checks. It uses an isolated memory store
and does not certify PostgreSQL deployment behavior or an external OIDC
provider.

The Agriculture, Faith, SME, and Transport sectors remain uncertified because
the Canon currently provides design rosters for them but no executable worker
manifests and runtime handlers.