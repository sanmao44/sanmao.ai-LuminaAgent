import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Expire only the selected persisted worker lease to model a process exit. */
export async function expireAgentRunLease(dataDir, runId) {
  const storePath = path.join(dataDir, 'agent-assistant-runs.json');
  const records = JSON.parse(await readFile(storePath, 'utf8'));
  const record = records.find((item) => item.runId === runId);
  if (!record) throw new Error(`Missing persisted agent run: ${runId}`);
  record.leaseExpiresAt = new Date(Date.now() - 60_000).toISOString();
  await writeFile(storePath, `${JSON.stringify(records, null, 2)}\n`);
}
