import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { PLANS } from '@/lib/plans';
import {
  getEffectivePlanIdWithAppleLedger,
  getPlanRank,
  isGenericPlanActive,
  isGoogleTrailblazerActive,
  isKnownPlanId,
  resolveAppleLedgerProduct,
} from '@/lib/access';
import PlanBreakdownChart from '@/components/admin/PlanBreakdownChart';
import PlanBreakdownTable from '@/components/admin/PlanBreakdownTable';
import { PLAN_PROVIDERS as PROVIDERS } from '@/lib/planProviders';

const PLAN_ORDER = ['observer', 'seeker', 'technician', 'explorer', 'investigator', 'trailblazer'];

// A ledger row counts while it is paid and not past its expiration.
function isActiveRow(row, now) {
  if (!row || (row.status !== 'active' && row.status !== 'paid')) return false;
  const ms = row.plan_expiration_date ? new Date(row.plan_expiration_date).getTime() : NaN;
  return Number.isFinite(ms) && ms > now.getTime();
}

// Which store backs this account: the trusted ledger rows first, then the
// webhook-written mirror fields for rows that have since been cleaned up.
function providerFor(user, rows, now) {
  const stores = new Set(rows.filter((r) => isActiveRow(r, now)).map((r) => r.store));
  if (stores.has('APP_STORE')) return 'apple';
  if (stores.has('PLAY_STORE')) return 'google';
  if (stores.has('ADMIN_GRANT')) return 'admin';
  if (stores.size) return 'other';
  if (isGoogleTrailblazerActive(user)) return 'google';
  if (isGenericPlanActive(user)) return 'apple';
  return 'none';
}

// Every paid, unexpired ledger row, paged so a long ledger is never truncated.
async function loadActiveLedger() {
  const rows = [];
  let cursor;
  for (let page = 0; page < 10; page += 1) {
    const result = await base44.entities.RevenueCatPurchase.filter(
      { status: { $in: ['active', 'paid'] } },
      { limit: 500, cursor },
    );
    rows.push(...(result?.items || []));
    if (!result?.has_more || !result?.next_cursor) break;
    cursor = result.next_cursor;
  }
  return rows;
}

// The plan an account actually holds: the generic/Google mirror fields plus its
// still-active App Store rows (the same resolution the app itself uses), then any
// active admin grant, whose product id carries the granted plan.
function planFor(user, rows, now) {
  const active = rows.filter((r) => isActiveRow(r, now));
  let planId = getEffectivePlanIdWithAppleLedger(
    user,
    active.filter((r) => r.store === 'APP_STORE'),
    resolveAppleLedgerProduct,
    now,
  );
  let rank = getPlanRank(planId);
  active.forEach((row) => {
    if (row.store !== 'ADMIN_GRANT') return;
    const granted = String(row.product_id || '').replace(/^admin_grant\./, '');
    if (isKnownPlanId(granted) && getPlanRank(granted) > rank) {
      planId = granted;
      rank = getPlanRank(granted);
    }
  });
  return planId;
}

export default function AdminPlanBreakdown() {
  const [users, setUsers] = useState([]);
  const [ledger, setLedger] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [u, r] = await Promise.all([
          base44.entities.User.list('-created_date', 500),
          loadActiveLedger(),
        ]);
        setUsers(Array.isArray(u) ? u : u?.items || []);
        setLedger(r);
      } catch (e) {
        console.error('Plan breakdown load failed:', e);
      }
      setLoading(false);
    })();
  }, []);

  const { data, totals, totalUsers } = useMemo(() => {
    const now = new Date();
    // Admins hold full access by role, not by purchase — counting them would
    // read as Trailblazer subscribers.
    const members = users.filter((u) => u?.role !== 'admin');
    const byUser = new Map();
    ledger.forEach((row) => {
      if (!row?.user_id) return;
      if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
      byUser.get(row.user_id).push(row);
    });

    const buckets = {};
    PLAN_ORDER.forEach((id) => {
      buckets[id] = { name: PLANS[id]?.name || id, total: 0 };
      PROVIDERS.forEach((p) => { buckets[id][p.key] = 0; });
    });
    const all = { name: 'All plans', total: 0 };
    PROVIDERS.forEach((p) => { all[p.key] = 0; });

    members.forEach((u) => {
      const resolved = planFor(u, byUser.get(u.id) || [], now);
      const planId = PLAN_ORDER.includes(resolved) ? resolved : 'observer';
      const provider = providerFor(u, byUser.get(u.id) || [], now);
      buckets[planId][provider] += 1;
      buckets[planId].total += 1;
      all[provider] += 1;
      all.total += 1;
    });

    return {
      data: PLAN_ORDER.map((id) => ({ id, ...buckets[id] })),
      totals: all,
      totalUsers: members.length,
    };
  }, [users, ledger]);

  return (
    <div className="rounded-lg border border-border/40 bg-card/40 p-3 mb-3">
      <div className="flex items-center justify-between gap-2 mb-1">
        <h3 className="text-xs font-heading uppercase tracking-wider text-foreground flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-primary" /> Plans &amp; Subscriptions
        </h3>
        <span className="text-[10px] text-muted-foreground">{totalUsers} members</span>
      </div>
      <p className="text-[11px] text-muted-foreground mb-2">
        Users on each plan, split by where the subscription was bought. Admins are excluded.
      </p>

      {loading ? (
        <div className="flex items-center justify-center h-40">
          <Loader2 className="w-6 h-6 text-primary animate-spin" />
        </div>
      ) : (
        <>
          <PlanBreakdownChart data={data} />
          <PlanBreakdownTable data={data} totals={totals} />
        </>
      )}
    </div>
  );
}