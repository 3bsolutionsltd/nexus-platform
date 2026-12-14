---
name: session-manager-operations
description: "Configure and use AWS Systems Manager Session Manager for Nexus VPS administration"
user-invocable: true
disable-model-invocation: true
---

# Session Manager operations

Use this skill to replace public SSH administration for the Nexus VPS.

## Procedure

1. Attach `AmazonSSMManagedInstanceCore` to the EC2 instance role.
2. Wait for the instance to appear as managed.
3. Start a browser Session Manager shell and verify `whoami`, hostname, and
   `/opt/nexus-platform` readiness.
4. Optionally install the AWS CLI and Session Manager Plugin on an operator
   workstation.
5. Use `aws ssm start-session --target INSTANCE_ID --region eu-north-1`.
6. Remove inbound SSH only after a Session Manager shell has been verified.

The operator workstation uses its own least-privilege AWS identity. Do not use
the EC2 role, deployment `.pem` key, Cognito client secret, or database
password on the workstation.
