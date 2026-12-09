// lib/changeAlerts.js — chg-01 change warnings for the Classic Job Board PUT (/api/jobs).
// MIRRORS cutting-pilot/src/lib/changeAlerts.ts until legacy retires: the matching, normalising and
// summary rules must stay byte-identical (cutting-pilot/scripts/change-alerts-parity.mjs checks it).
// Best-effort: runs after the save succeeded and never throws.
// Sources (`order_change_alerts.source`): this file only writes 'legacy_jobs'. The v2 writers use
// order_edit, qb_review, shipment_edit, ship_date_sync, load_times_sync (chg-01) and chg-03's
// load_carrier_edit, load_time_edit, load_shipday_edit, board_ship_date — v2-only routes, so their
// per-load summary helpers have no legacy mirror.

export const ON_SCHEDULE_STATUSES = new Set(['not_started', 'in_production', 'done', 'loading']);
export const SUMMARY_MAX = 140;
export const LINES_BOL_PREFIX = 'Lines changed: ';
export const SHIP_TO_KEYS = [
  'ship_to_company', 'ship_to_attention', 'ship_to_street', 'ship_to_street2',
  'ship_to_city', 'ship_to_state', 'ship_to_zip',
];
const LINE_FIELDS = ['quantity', 'dimensions', 'density', 'description', 'part_number'];

export const normText = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
export const normQty = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
// Matching key — exactly lib/lineItems.js (trim only).
const matchKey = (v) => String(v ?? '').trim();

function brief(l) {
  const b = {
    part_number: normText(l.part_number),
    description: normText(l.description),
    quantity: normQty(l.quantity),
    dimensions: normText(l.dimensions),
    density: normText(l.density),
  };
  return { label: b.dimensions || b.description || b.part_number, ...b };
}

export function diffLines(before, after) {
  const prev = Array.isArray(before) ? before : [];
  const next = Array.isArray(after) ? after : [];
  const prevIds = new Set(prev.map((r) => (r.id ? String(r.id) : '')).filter(Boolean));
  const used = new Set();
  const assigned = next.map(() => null);

  next.forEach((li, i) => {
    const id = li && li.id ? String(li.id) : '';
    if (!id || !prevIds.has(id)) return;
    const j = prev.findIndex((r, k) => !used.has(k) && String(r.id ?? '') === id);
    if (j >= 0) { used.add(j); assigned[i] = j; }
  });
  next.forEach((li, i) => {
    if (assigned[i] != null) return;
    const pn = matchKey(li?.part_number);
    const dim = matchKey(li?.dimensions);
    const j = prev.findIndex((r, k) => !used.has(k) && matchKey(r.part_number) === pn && matchKey(r.dimensions) === dim);
    if (j >= 0) { used.add(j); assigned[i] = j; }
  });

  const added = [];
  const changed = [];
  next.forEach((li, i) => {
    const a = brief(li ?? {});
    const j = assigned[i];
    if (j == null) { added.push(a); return; }
    const b = brief(prev[j]);
    const fields = {};
    for (const f of LINE_FIELDS) {
      if (a[f] !== b[f]) fields[f] = [b[f], a[f]];
    }
    if (Object.keys(fields).length) changed.push({ label: a.label || b.label, fields });
  });
  const removed = prev.filter((_, k) => !used.has(k)).map(brief);

  if (!added.length && !removed.length && !changed.length) return null;
  return { added, removed, changed };
}

const dash = (v) => (v === '' ? '—' : String(v));

function changeParts(c) {
  const out = [];
  const f = c.fields;
  if (f.dimensions) out.push(`Dims ${dash(f.dimensions[0])} → ${dash(f.dimensions[1])}`);
  if (f.quantity) out.push(`Qty ${f.quantity[0]} → ${f.quantity[1]} on ${c.label}`);
  if (f.density) out.push(`Density ${dash(f.density[0])} → ${dash(f.density[1])} on ${c.label}`);
  if (f.part_number) out.push(`Part # ${dash(f.part_number[0])} → ${dash(f.part_number[1])} on ${c.label}`);
  if (f.description) out.push(`Description changed on ${c.label}`);
  return out;
}

export function joinCapped(parts, prefix = '', max = SUMMARY_MAX) {
  const full = prefix + parts.join('; ');
  if (full.length <= max) return full;
  for (let k = parts.length - 1; k >= 1; k--) {
    const s = `${prefix}${parts.slice(0, k).join('; ')}; +${parts.length - k} more`;
    if (s.length <= max) return s;
  }
  const tail = parts.length > 1 ? `; +${parts.length - 1} more` : '';
  const room = max - prefix.length - tail.length - 1;
  return `${prefix}${parts[0].slice(0, Math.max(room, 0))}…${tail}`;
}

export function summarizeLines(diff, prefix = '') {
  const parts = [];
  for (const c of diff.changed) parts.push(...changeParts(c));
  for (const a of diff.added) parts.push(`+1 line (${a.label || 'blank'} ×${a.quantity})`);
  for (const r of diff.removed) parts.push(`−1 line (${r.label || 'blank'})`);
  return joinCapped(parts, prefix);
}

const normLoads = (v) => Math.max(Number(v) || 1, 1);

// Trailer # is deliberately not a field here (Steve: it only appears on the digital copies).
export function diffShipping(before, after) {
  const out = {};
  if ('carrier' in after && normText(before.carrier) !== normText(after.carrier)) {
    out.carrier = [normText(before.carrier), normText(after.carrier)];
  }
  const addrKeys = SHIP_TO_KEYS.filter((k) => k in after && normText(before[k]) !== normText(after[k]));
  if (addrKeys.length) {
    const from = {};
    const to = {};
    for (const k of addrKeys) { from[k] = normText(before[k]); to[k] = normText(after[k]); }
    out.address = { from, to };
  }
  if ('load_count' in after && normLoads(before.load_count) !== normLoads(after.load_count)) {
    out.load_count = [normLoads(before.load_count), normLoads(after.load_count)];
  }
  return Object.keys(out).length ? out : null;
}

export function summarizeShipping(changes) {
  const parts = [];
  if (changes.carrier) parts.push(`Carrier ${dash(changes.carrier[0])} → ${dash(changes.carrier[1])}`);
  if (changes.address) parts.push('Ship-to address changed');
  if (changes.load_count) parts.push(`Loads ${changes.load_count[0]} → ${changes.load_count[1]}`);
  return joinCapped(parts);
}

export function isOnSchedule(job) {
  if (!job) return false;
  return !job.archived_at && ON_SCHEDULE_STATUSES.has(String(job.status ?? ''));
}

export async function readLineSnaps(db, jobId) {
  const { results } = await db
    .prepare('SELECT id, part_number, description, quantity, dimensions, density FROM job_line_items WHERE job_id = ? ORDER BY sort_order ASC')
    .bind(jobId)
    .all();
  return results ?? [];
}

export async function recordAlerts(db, rows) {
  if (!rows.length) return 0;
  try {
    await db.batch(rows.map((r) =>
      db.prepare(
        `INSERT INTO order_change_alerts (id, job_id, kind, source, load_number, summary, detail_json, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(), r.job_id, r.kind, r.source, r.load_number ?? null,
        r.summary, r.detail === undefined ? null : JSON.stringify(r.detail), r.created_by ?? null,
      )
    ));
    return rows.length;
  } catch (e) {
    console.error('change-alerts: record failed:', String(e?.message || e));
    return 0;
  }
}

// Same contract as changeAlerts.ts recordOrderChangeAlerts. Never throws.
export async function recordOrderChangeAlerts(db, { jobId, job, source, createdBy, beforeLines, afterLines, shipping }) {
  try {
    if (!isOnSchedule(job)) return 0;
    const lines = beforeLines && afterLines ? diffLines(beforeLines, afterLines) : null;
    const ship = shipping ? diffShipping(shipping.before, shipping.after) : null;
    if (!lines && !ship) return 0;
    const rows = [];
    const base = { job_id: jobId, source, created_by: createdBy ?? null };
    if (lines) rows.push({ ...base, kind: 'lines', summary: summarizeLines(lines), detail: { lines } });
    const hasBols = !!(await db.prepare('SELECT 1 AS x FROM bols WHERE job_id = ? LIMIT 1').bind(jobId).first());
    if (hasBols && lines) rows.push({ ...base, kind: 'bol', summary: summarizeLines(lines, LINES_BOL_PREFIX), detail: { lines } });
    if (hasBols && ship) rows.push({ ...base, kind: 'bol', summary: summarizeShipping(ship), detail: { shipping: ship } });
    return await recordAlerts(db, rows);
  } catch (e) {
    console.error('change-alerts: order hook failed:', String(e?.message || e));
    return 0;
  }
}
