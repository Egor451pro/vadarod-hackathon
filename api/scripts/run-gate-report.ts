/**
 * Emit reports/hackathon-test-report.json from the combat gate suite (not white-box matrix).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const reportPath = join(root, 'reports/hackathon-test-report.json');

const started = Date.now();
const result = spawnSync(
  process.execPath,
  [
    '--import', 'tsx',
    '--test',
    'src/gate/httpAgent.gate.test.ts',
    'src/gate/confirmSafety.gate.test.ts',
    'src/gate/serviceMode.gate.test.ts',
    'src/gate/sseSteps.gate.test.ts',
    'src/gate/bankConfirmation.gate.test.ts',
    'src/gate/moneyFloat.gate.test.ts',
    'src/gate/auditChain.gate.test.ts',
    'src/gate/httpSign.gate.test.ts',
    'src/gate/explainReload.gate.test.ts',
    'src/gate/operatorControls.gate.test.ts',
  ],
  {
    cwd: join(root, 'api'),
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://localhost/test',
      JWT_SECRET: process.env.JWT_SECRET ?? 'gate-report-secret',
    },
  },
);

const ok = result.status === 0;
const report = {
  generatedAt: new Date().toISOString(),
  source: 'gate',
  durationMs: Date.now() - started,
  ok,
  exitCode: result.status,
  suites: [
    'httpAgent.gate',
    'confirmSafety.gate',
    'serviceMode.gate',
    'sseSteps.gate',
    'bankConfirmation.gate',
    'moneyFloat.gate',
    'auditChain.gate',
    'httpSign.gate',
    'explainReload.gate',
    'operatorControls.gate',
  ],
  stdoutTail: (result.stdout ?? '').slice(-4000),
  stderrTail: (result.stderr ?? '').slice(-2000),
};

mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(ok ? `Gate report OK → ${reportPath}` : `Gate report FAILED → ${reportPath}`);
process.exit(ok ? 0 : 1);
