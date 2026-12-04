import { serviceDb as db } from "./db";

// Credit balance funds real audit/campaign job cost. The debit itself happens
// in lib/engine/finish-job.ts, in the same transaction that completes the job,
// so a job is never charged twice or completed without being charged. The
// audit and campaign routes refuse to queue new work once the balance is at or
// below zero. vis_audit_log's cost_usd is a display of the same spend, not a
// second ledger: vis_credits_ledger is the one source of truth for "can this
// account afford to run something."
export async function getCreditBalance(accountId: number): Promise<number> {
  const { balance } = (await db
    .prepare("SELECT COALESCE(SUM(delta_usd), 0) AS balance FROM vis_credits_ledger WHERE account_id = ?")
    .get(accountId)) as { balance: string | null };
  return Number(balance) || 0;
}
