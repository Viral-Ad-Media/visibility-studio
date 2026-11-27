import { NextResponse } from "next/server";
import { ApiError, apiRoute } from "@/lib/api";
import { getCreditBalance } from "@/lib/billing";
import db, { getRequestAccount } from "@/lib/db";
import type { Account, Audit, Campaign } from "@/lib/shared";

export const dynamic = "force-dynamic";

export type OfflineBusinessRecord = {
  id: number;
  audit_id: number;
  name: string;
  category: string | null;
  location: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  seo_score: number | null;
  conversion_score: number | null;
  trust_score: number | null;
  opportunity_score: number | null;
  priority: "High" | "Medium" | "Low" | null;
  visibility_issues: string | null;
  website_improvements: string | null;
  outreach_subject: string | null;
  outreach_email: string | null;
  crm_status: string;
  created_at: string;
};

export type OfflineCampaignRecord = Campaign & {
  audit_query: string | null;
  total: number;
  mockups_ready: number;
  links_ready: number;
  booked_or_won: number;
};

export type OfflineSnapshot = {
  version: 1;
  syncedAt: string;
  account: {
    id: number;
    name: string;
    role: string;
    creditBalance: number;
  };
  stats: {
    totalAudits: number;
    totalBusinesses: number;
    highPriority: number;
    verifiedEmails: number;
    outreachDrafts: number;
    totalCampaigns: number;
    bookedOrWon: number;
  };
  audits: Audit[];
  businesses: OfflineBusinessRecord[];
  campaigns: OfflineCampaignRecord[];
};

export const GET = apiRoute(async () => {
  const { accountId, role } = await getRequestAccount();
  if (!accountId) throw new ApiError("Workspace required", 403);

  const [account, creditBalance, audits, businesses, campaigns] =
    await Promise.all([
      db
        .prepare(
          "SELECT id, name, access_granted, trial_ends_at FROM vis_accounts WHERE id = ?",
        )
        .get(accountId) as Promise<Account | undefined>,
      getCreditBalance(accountId).catch(() => 0),
      db
        .prepare(
          `SELECT id, query, category, location, target_count, notes, status, summary_md, error, created_at, updated_at
           FROM vis_audits
           ORDER BY id DESC
           LIMIT 100`,
        )
        .all() as Promise<Audit[]>,
      db
        .prepare(
          `SELECT id, audit_id, name, category, location, website, phone, email,
                  seo_score, conversion_score, trust_score, opportunity_score, priority,
                  visibility_issues, website_improvements, outreach_subject, outreach_email,
                  crm_status, created_at
           FROM vis_businesses
           ORDER BY id DESC
           LIMIT 500`,
        )
        .all() as Promise<OfflineBusinessRecord[]>,
      db
        .prepare(
          `SELECT c.id, c.audit_id, c.name, c.created_at, c.updated_at,
                  a.query AS audit_query,
                  COUNT(cb.id)::int AS total,
                  COALESCE(SUM(CASE WHEN cb.redesign_status = 'ready' THEN 1 ELSE 0 END), 0)::int AS mockups_ready,
                  COALESCE(SUM(CASE WHEN cb.booking_status = 'ready' THEN 1 ELSE 0 END), 0)::int AS links_ready,
                  COALESCE(SUM(CASE WHEN cb.stage IN ('Booked', 'Won') THEN 1 ELSE 0 END), 0)::int AS booked_or_won
           FROM vis_campaigns c
           LEFT JOIN vis_campaign_businesses cb ON cb.campaign_id = c.id
           LEFT JOIN vis_audits a ON a.id = c.audit_id
           GROUP BY c.id, a.query
           ORDER BY c.id DESC
           LIMIT 100`,
        )
        .all() as Promise<OfflineCampaignRecord[]>,
    ]);

  if (!account) throw new ApiError("Account not found", 404);

  const highPriority = businesses.filter((b) => b.priority === "High").length;
  const verifiedEmails = businesses.filter(
    (b) => b.email && b.email !== "not found",
  ).length;
  const outreachDrafts = businesses.filter((b) => !!b.outreach_email).length;
  const bookedOrWon = campaigns.reduce((sum, c) => sum + c.booked_or_won, 0);

  const snapshot: OfflineSnapshot = {
    version: 1,
    syncedAt: new Date().toISOString(),
    account: {
      id: account.id,
      name: account.name,
      role: role ?? "member",
      creditBalance,
    },
    stats: {
      totalAudits: audits.length,
      totalBusinesses: businesses.length,
      highPriority,
      verifiedEmails,
      outreachDrafts,
      totalCampaigns: campaigns.length,
      bookedOrWon,
    },
    audits,
    businesses,
    campaigns,
  };

  return NextResponse.json(snapshot, {
    headers: { "Cache-Control": "private, no-store" },
  });
}, false);
