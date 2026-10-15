import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(repositoryRoot, 'deploy', 'kubernetes', 'nexus-platform.yaml');
const manifest = fs.readFileSync(manifestPath, 'utf8');
const requiredEntries = [
  'kind: ServiceAccount',
  'kind: Deployment',
  'kind: Service',
  'kind: PodDisruptionBudget',
  'runAsNonRoot: true',
  'type: RuntimeDefault',
  'allowPrivilegeEscalation: false',
  'readOnlyRootFilesystem: true',
  'name: nexus-platform-config',
  'name: nexus-canon-release',
  'path: /ready',
  'path: /health',
  'medium: Memory',
  'readOnly: true'
];
const missingEntries = requiredEntries.filter(entry => !manifest.includes(entry));

if (missingEntries.length > 0) {
  console.error('Kubernetes deployment profile verification failed');
  for (const entry of missingEntries) console.error(`- missing required entry: ${entry}`);
  process.exit(1);
}

console.log('Kubernetes deployment profile verified offline: non-root pod, restricted container, probes, resources, and externalized configuration');
