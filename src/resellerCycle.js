const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const runAsync = (db, sql, p = []) => new Promise((res, rej) => db.run(sql, p, function (e) { e ? rej(e) : res(this); }));
const getAsync = (db, sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => e ? rej(e) : res(r)));
const allAsync = (db, sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => e ? rej(e) : res(r || [])));

async function getResellerCycleConfig(db) {
  await runAsync(db, "INSERT OR IGNORE INTO reseller_config (id, discount_percent, min_topup_reseller, monthly_target_trx, monthly_target_spend) VALUES (1, 0, 0, 3, 0)");
  return (await getAsync(db, "SELECT COALESCE(discount_percent,0) AS discount_percent, COALESCE(min_topup_reseller,0) AS min_topup_reseller, COALESCE(monthly_target_trx,0) AS monthly_target_trx, COALESCE(monthly_target_spend,0) AS monthly_target_spend FROM reseller_config WHERE id = 1")) || { discount_percent: 0, min_topup_reseller: 0, monthly_target_trx: 3, monthly_target_spend: 0 };
}

async function updateResellerCycleConfig(db, patch = {}) {
  const cur = await getResellerCycleConfig(db);
  const next = {
    discount_percent: patch.discount_percent !== undefined ? Number(patch.discount_percent) : Number(cur.discount_percent),
    min_topup_reseller: patch.min_topup_reseller !== undefined ? Number(patch.min_topup_reseller) : Number(cur.min_topup_reseller),
    monthly_target_trx: patch.monthly_target_trx !== undefined ? Number(patch.monthly_target_trx) : Number(cur.monthly_target_trx),
    monthly_target_spend: patch.monthly_target_spend !== undefined ? Number(patch.monthly_target_spend) : Number(cur.monthly_target_spend)
  };
  await runAsync(db, "UPDATE reseller_config SET discount_percent=?, min_topup_reseller=?, monthly_target_trx=?, monthly_target_spend=? WHERE id=1", [next.discount_percent, next.min_topup_reseller, next.monthly_target_trx, next.monthly_target_spend]);
  return next;
}

async function handleTopupUpgrade(bot, db, userId, topupAmount, adminIds = []) {
  try {
    const uid = Number(userId), amt = Number(topupAmount || 0);
    if (!uid || amt <= 0 || adminIds.includes(uid)) return false;
    const cfg = await getResellerCycleConfig(db);
    if (cfg.min_topup_reseller <= 0 || amt < cfg.min_topup_reseller) return false;
    const user = await getAsync(db, "SELECT role FROM users WHERE user_id = ?", [uid]);
    if (!user || user.role !== "member") return false;
    const now = Date.now();
    const res = await runAsync(db, "UPDATE users SET role = 'reseller', reseller_since = ? WHERE user_id = ? AND role = 'member'", [now, uid]);
    if (res.changes > 0 && bot && bot.telegram) {
      bot.telegram.sendMessage(uid, `🎉 *SELAMAT! ANDA MENJADI RESELLER*\nTop-up *Rp${amt.toLocaleString("id-ID")}* memenuhi minimal *Rp${cfg.min_topup_reseller.toLocaleString("id-ID")}* (Diskon *${cfg.discount_percent}%*).`, { parse_mode: "Markdown" }).catch(() => {});
      return true;
    }
    return false;
  } catch (_) { return false; }
}

function parseTs(row) {
  const raw = row.waktu_transaksi || row.waktu || row.timestamp || row.created_at;
  if (!raw) return 0;
  if (typeof raw === "number") return raw < 1e12 ? raw * 1000 : raw;
  const p = Date.parse(String(raw));
  return Number.isNaN(p) ? 0 : p;
}

async function evaluateMonthlyResellers(bot, db, adminIds = []) {
  try {
    const cfg = await getResellerCycleConfig(db);
    if (cfg.monthly_target_trx <= 0 && cfg.monthly_target_spend <= 0) return;
    const now = Date.now();
    const resellers = await allAsync(db, "SELECT user_id, COALESCE(reseller_since, 0) AS reseller_since FROM users WHERE role = 'reseller'");
    const trxRows = await allAsync(db, "SELECT user_id, harga, waktu_transaksi FROM log_penjualan");
    for (const r of resellers) {
      const uid = Number(r.user_id);
      if (adminIds.includes(uid)) continue;
      const start = Number(r.reseller_since || 0);
      if (start <= 0) { await runAsync(db, "UPDATE users SET reseller_since = ? WHERE user_id = ?", [now, uid]); continue; }
      if (now - start < THIRTY_DAYS_MS) continue;
      let cnt = 0, spend = 0;
      for (const t of trxRows) {
        if (Number(t.user_id) !== uid) continue;
        const ts = parseTs(t);
        if (ts >= start && ts <= now) { cnt++; spend += Number(t.harga || 0); }
      }
      if ((cfg.monthly_target_trx <= 0 || cnt >= cfg.monthly_target_trx) && (cfg.monthly_target_spend <= 0 || spend >= cfg.monthly_target_spend)) {
        await runAsync(db, "UPDATE users SET reseller_since = ? WHERE user_id = ?", [now, uid]);
      } else {
        await runAsync(db, "UPDATE users SET role = 'member', reseller_since = 0 WHERE user_id = ?", [uid]);
        if (bot && bot.telegram) bot.telegram.sendMessage(uid, `📉 *STATUS RESELLER BERAKHIR*\nStatus diturunkan ke *Member Biasa* karena target 30 hari belum terpenuhi. Top-up minimal *Rp${cfg.min_topup_reseller.toLocaleString("id-ID")}* untuk menjadi reseller lagi.`, { parse_mode: "Markdown" }).catch(() => {});
      }
    }
  } catch (_) {}
}

module.exports = { getResellerCycleConfig, updateResellerCycleConfig, handleTopupUpgrade, evaluateMonthlyResellers };
