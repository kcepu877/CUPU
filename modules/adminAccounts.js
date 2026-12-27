const axios = require('axios');
const { db, adminIds, userState, logger } = require('../src/config');
const { showLoading } = require('../src/utils');
const { buildAccountMessage } = require('./create');
const { ensureUserAccountsTable } = require('./userAccounts');

const USER_PAGE_SIZE = 10;
const ACC_PAGE_SIZE = 8;

function isAdmin(userId) {
  return adminIds.includes(Number(userId));
}

function ensureRestrictionTables() {
  db.run(`
    CREATE TABLE IF NOT EXISTS user_restrictions (
      user_id INTEGER PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('blocked', 'kicked')),
      reason TEXT DEFAULT '',
      action_by INTEGER DEFAULT 0,
      updated_at INTEGER DEFAULT (strftime('%s','now'))
    )
  `);
}

function getUserRestriction(userId) {
  ensureRestrictionTables();
  return new Promise((resolve) => {
    if (isAdmin(userId)) return resolve(null);
    db.get(
      'SELECT user_id, status, reason, updated_at FROM user_restrictions WHERE user_id = ?',
      [Number(userId)],
      (err, row) => {
        if (err || !row) return resolve(null);
        resolve(row);
      }
    );
  });
}

function touchUserActivity(userId) {
  const uid = Number(userId);
  if (!uid) return;
  const now = Math.floor(Date.now() / 1000);
  db.run('UPDATE users SET last_active = ? WHERE user_id = ?', [now, uid], () => {});
}

function getAutoKickConfig() {
  return new Promise((resolve) => {
    db.get('SELECT auto_kick_days, auto_kick_min_trx FROM ui_config WHERE id = 1', (err, row) => {
      if (err || !row) return resolve({ days: 0, minTrx: 1 });
      const days = Math.max(0, Number(row.auto_kick_days) || 0);
      const minTrx = Math.max(1, Number(row.auto_kick_min_trx) || 1);
      resolve({ days, minTrx });
    });
  });
}

function setAutoKickConfig(days, minTrx = 1) {
  const cleanDays = Math.max(0, parseInt(days, 10) || 0);
  const cleanMinTrx = Math.max(1, parseInt(minTrx, 10) || 1);
  return new Promise((resolve, reject) => {
    db.run(
      'UPDATE ui_config SET auto_kick_days = ?, auto_kick_min_trx = ? WHERE id = 1',
      [cleanDays, cleanMinTrx],
      (err) => {
        if (err) return reject(err);
        resolve({ days: cleanDays, minTrx: cleanMinTrx });
      }
    );
  });
}

function countUserTransactionsSince(userId, cutoffEpoch) {
  const uid = Number(userId);
  const cutoffIso = new Date(cutoffEpoch * 1000).toISOString();
  return new Promise((resolve) => {
    db.get(
      `SELECT
         (SELECT COUNT(*) FROM log_penjualan WHERE user_id = ? AND waktu_transaksi >= ?) +
         (SELECT COUNT(*) FROM topup_log WHERE user_id = ? AND waktu >= ?) AS total_trx`,
      [uid, cutoffIso, uid, cutoffIso],
      (err, row) => resolve(err || !row ? 0 : Number(row.total_trx || 0))
    );
  });
}

async function runAutoKickInactiveUsers() {
  ensureRestrictionTables();
  const { days, minTrx } = await getAutoKickConfig();
  if (days <= 0) return 0;

  const now = Math.floor(Date.now() / 1000);
  const cutoff = now - days * 86400;

  const candidateRows = await new Promise((resolve) => {
    db.all(
      `SELECT u.user_id, COALESCE(NULLIF(u.joined_at, 0), u.last_active, 0) AS reg_epoch
       FROM users u
       LEFT JOIN user_restrictions ur ON ur.user_id = u.user_id
       WHERE ur.user_id IS NULL
         AND COALESCE(NULLIF(u.joined_at, 0), u.last_active, 0) > 0
         AND COALESCE(NULLIF(u.joined_at, 0), u.last_active, 0) < ?`,
      [cutoff],
      (err, rows) => resolve(err || !rows ? [] : rows)
    );
  });

  let kickedCount = 0;
  for (const row of candidateRows) {
    const uid = Number(row.user_id);
    if (isAdmin(uid)) continue;

    const trxCount = await countUserTransactionsSince(uid, cutoff);
    if (trxCount >= minTrx) continue;

    await new Promise((resolve) => {
      db.run(
        `INSERT INTO user_restrictions (user_id, status, reason, action_by, updated_at)
         VALUES (?, 'kicked', ?, 0, ?)
         ON CONFLICT(user_id) DO NOTHING`,
        [uid, `Transaksi ${trxCount}/${minTrx} dalam ${days} hari terakhir`, now],
        function () {
          if (this && this.changes > 0) kickedCount += 1;
          resolve();
        }
      );
    });
  }

  if (kickedCount > 0 && logger) {
    logger.info(`👢 Auto-kick (${days} hari, min ${minTrx} trx): ${kickedCount} user dikunci akses botnya (saldo & VPN tetap aktif).`);
  }
  return kickedCount;
}

function getDeleteEndpoint(proto) {
  const map = {
    ssh: 'deletessh',
    vmess: 'deletevmess',
    vless: 'deletevless',
    trojan: 'deletetrojan',
    noobz: 'deletenoobz',
  };
  return map[String(proto).toLowerCase()] || null;
}

async function renderAdminUserList(ctx, page = 1, roleFilter = 'all') {
  ensureUserAccountsTable();
  ensureRestrictionTables();
  const safePage = Math.max(1, Number(page) || 1);
  const filter = ['all', 'member', 'reseller', 'restricted'].includes(roleFilter) ? roleFilter : 'all';

  let whereSql = '';
  const params = [];
  if (filter === 'member' || filter === 'reseller') {
    whereSql = "WHERE LOWER(COALESCE(u.role, 'member')) = ?";
    params.push(filter);
  } else if (filter === 'restricted') {
    whereSql = 'WHERE ur.user_id IS NOT NULL';
  }

  const countInfo = await new Promise((resolve) => {
    db.get(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN LOWER(COALESCE(u.role, 'member')) = 'reseller' THEN 1 ELSE 0 END) AS total_reseller,
         SUM(CASE WHEN LOWER(COALESCE(u.role, 'member')) != 'reseller' THEN 1 ELSE 0 END) AS total_member,
         SUM(CASE WHEN ur.user_id IS NOT NULL THEN 1 ELSE 0 END) AS total_restricted
       FROM users u
       LEFT JOIN user_restrictions ur ON ur.user_id = u.user_id`,
      [],
      (err, row) => resolve(err || !row ? { total: 0, total_reseller: 0, total_member: 0, total_restricted: 0 } : row)
    );
  });

  const filteredTotal =
    filter === 'reseller'
      ? Number(countInfo.total_reseller || 0)
      : filter === 'member'
      ? Number(countInfo.total_member || 0)
      : filter === 'restricted'
      ? Number(countInfo.total_restricted || 0)
      : Number(countInfo.total || 0);

  const totalPages = Math.max(1, Math.ceil(filteredTotal / USER_PAGE_SIZE));
  const curPage = Math.min(safePage, totalPages);
  const offset = (curPage - 1) * USER_PAGE_SIZE;

  db.all(
    `SELECT
       u.user_id,
       u.saldo,
       u.last_active,
       COALESCE(u.role, 'member') AS role,
       ur.status AS restrict_status,
       COALESCE(
         (SELECT lp.username FROM log_penjualan lp WHERE lp.user_id = u.user_id AND lp.username != '' ORDER BY lp.id DESC LIMIT 1),
         (SELECT tl.username FROM topup_log tl WHERE tl.user_id = u.user_id AND tl.username != '' ORDER BY tl.id DESC LIMIT 1),
         ''
       ) AS tg_username,
       (SELECT COUNT(*) FROM user_vpn_accounts uva WHERE uva.user_id = u.user_id) AS total_vpn
     FROM users u
     LEFT JOIN user_restrictions ur ON ur.user_id = u.user_id
     ${whereSql}
     ORDER BY total_vpn DESC, u.id DESC
     LIMIT ? OFFSET ?`,
    [...params, USER_PAGE_SIZE, offset],
    async (err, rows) => {
      if (err) {
        return ctx.reply('❌ *Gagal memuat daftar user.*', { parse_mode: 'Markdown' });
      }

      const akCfg = await getAutoKickConfig();
      const filterLabel =
        filter === 'all' ? 'Semua' : filter === 'reseller' ? 'Reseller' : filter === 'member' ? 'Member' : 'Kick/Block';

      let header =
        `👥 *DAFTAR USER BOT*\n` +
        `📊 Total: *${countInfo.total || 0}* (Member: *${countInfo.total_member || 0}* | Reseller: *${countInfo.total_reseller || 0}* | Terkunci: *${countInfo.total_restricted || 0}*)\n` +
        `⏱️ Auto-Kick Inaktif: *${akCfg.days > 0 ? `${akCfg.days} Hari (Min ${akCfg.minTrx} Trx)` : 'OFF'}*\n` +
        `🏷️ Filter: *${filterLabel}* | 📄 Hal *${curPage}/${totalPages}*\n` +
        `_Klik user untuk detail akun VPN, saldo, Kick, atau Block:_\n\n`;

      const kb = [
        [
          { text: `${filter === 'all' ? '✅ ' : ''}Semua`, callback_data: 'adm_users_1_all' },
          { text: `${filter === 'member' ? '✅ ' : ''}Member`, callback_data: 'adm_users_1_member' },
          { text: `${filter === 'reseller' ? '✅ ' : ''}Reseller`, callback_data: 'adm_users_1_reseller' },
          { text: `${filter === 'restricted' ? '✅ ' : ''}Kick/Block`, callback_data: 'adm_users_1_restricted' },
        ],
      ];

      if (!rows || rows.length === 0) {
        header += '_Belum ada user terdaftar pada kategori ini._\n';
      } else {
        let btnRow = [];
        rows.forEach((u, idx) => {
          const num = offset + idx + 1;
          const unameClean = String(u.tg_username || '').replace(/^@/, '').trim();
          const displayHandle = unameClean ? `@${unameClean.replace(/_/g, '\\_')}` : `ID:${u.user_id}`;
          const roleTag = String(u.role).toLowerCase() === 'reseller' ? 'RESELLER' : 'MEMBER';
          const statusTag =
            u.restrict_status === 'blocked'
              ? ' 🚫[BLOCK]'
              : u.restrict_status === 'kicked'
              ? ' 👢[KICK]'
              : '';
          const saldoStr = Number(u.saldo || 0).toLocaleString('id-ID');

          header += `${num}. *${displayHandle}* (\`${u.user_id}\`) • ${roleTag}${statusTag}\n   └ 💰 Rp${saldoStr} | 🔐 *${u.total_vpn} Akun VPN*\n`;

          const btnPrefix = u.restrict_status === 'blocked' ? '🚫 ' : u.restrict_status === 'kicked' ? '👢 ' : '';
          btnRow.push({
            text: `${btnPrefix}${displayHandle} (${u.total_vpn})`,
            callback_data: `adm_uacc_${u.user_id}_1`,
          });
          if (btnRow.length === 2) {
            kb.push(btnRow);
            btnRow = [];
          }
        });
        if (btnRow.length > 0) kb.push(btnRow);
      }

      const navRow = [];
      if (curPage > 1) navRow.push({ text: '⬅️ Prev', callback_data: `adm_users_${curPage - 1}_${filter}` });
      if (curPage < totalPages) navRow.push({ text: 'Next ➡️', callback_data: `adm_users_${curPage + 1}_${filter}` });
      if (navRow.length > 0) kb.push(navRow);

      kb.push([{ text: `⏱️ Set Auto-Kick (${akCfg.days > 0 ? `${akCfg.days}hr / Min ${akCfg.minTrx} Trx` : 'OFF'})`, callback_data: 'adm_set_autokick' }]);
      kb.push([{ text: '🔙 Menu Admin', callback_data: 'admin_menu_back' }]);

      try {
        await ctx.editMessageText(header, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
      } catch (e) {
        await ctx.reply(header, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
      }
    }
  );
}

async function renderUserVpnAccountsForAdmin(ctx, targetUserId, page = 1) {
  ensureUserAccountsTable();
  ensureRestrictionTables();
  const uid = Number(targetUserId);
  const safePage = Math.max(1, Number(page) || 1);

  const userInfo = await new Promise((resolve) => {
    db.get(
      `SELECT
         u.user_id,
         u.saldo,
         u.last_active,
         COALESCE(u.role, 'member') AS role,
         ur.status AS restrict_status,
         ur.reason AS restrict_reason,
         COALESCE(
           (SELECT lp.username FROM log_penjualan lp WHERE lp.user_id = u.user_id AND lp.username != '' ORDER BY lp.id DESC LIMIT 1),
           (SELECT tl.username FROM topup_log tl WHERE tl.user_id = u.user_id AND tl.username != '' ORDER BY tl.id DESC LIMIT 1),
           ''
         ) AS tg_username
       FROM users u
       LEFT JOIN user_restrictions ur ON ur.user_id = u.user_id
       WHERE u.user_id = ?`,
      [uid],
      (err, row) =>
        resolve(
          err || !row
            ? { user_id: uid, saldo: 0, last_active: 0, role: 'member', restrict_status: null, restrict_reason: '', tg_username: '' }
            : row
        )
    );
  });

  const stats = await new Promise((resolve) => {
    db.get(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN is_trial = 0 AND LOWER(username) NOT LIKE 'trial%' THEN 1 ELSE 0 END) AS paid,
         SUM(CASE WHEN is_trial = 1 OR LOWER(username) LIKE 'trial%' THEN 1 ELSE 0 END) AS trial
       FROM user_vpn_accounts WHERE user_id = ?`,
      [uid],
      (err, row) => resolve(err || !row ? { total: 0, paid: 0, trial: 0 } : row)
    );
  });

  const totalRows = Number(stats.total || 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / ACC_PAGE_SIZE));
  const curPage = Math.min(safePage, totalPages);
  const offset = (curPage - 1) * ACC_PAGE_SIZE;

  db.all(
    `SELECT u.*, s.nama_server
     FROM user_vpn_accounts u
     LEFT JOIN Server s ON s.id = u.server_id
     WHERE u.user_id = ?
     ORDER BY u.id DESC
     LIMIT ? OFFSET ?`,
    [uid, ACC_PAGE_SIZE, offset],
    async (err, rows) => {
      if (err) {
        return ctx.reply('❌ *Gagal memuat akun VPN milik user ini.*', { parse_mode: 'Markdown' });
      }

      const unameClean = String(userInfo.tg_username || '').replace(/^@/, '').trim();
      const handleTitle = unameClean ? `@${unameClean.replace(/_/g, '\\_')} (\`${uid}\`)` : `\`${uid}\``;
      const roleLabel = String(userInfo.role).toUpperCase();
      const rStatus = userInfo.restrict_status;
      const statusText =
        rStatus === 'blocked'
          ? '🚫 DIBLOKIR (Akses Bot Dikunci)'
          : rStatus === 'kicked'
          ? '👢 DI-KICK (Akses Bot Dikunci)'
          : '✅ AKTIF';
      const lastActiveText =
        Number(userInfo.last_active) > 0
          ? new Date(Number(userInfo.last_active) * 1000).toLocaleString('id-ID')
          : '-';
      const now = Math.floor(Date.now() / 1000);

      let header =
        `🔐 *KELOLA USER & AKUN VPN*\n` +
        `👤 User: ${handleTitle} • *${roleLabel}*\n` +
        `🚦 Status Bot: *${statusText}*\n` +
        (userInfo.restrict_reason ? `📝 Keterangan: _${userInfo.restrict_reason}_\n` : '') +
        `🕒 Terakhir Aktif: \`${lastActiveText}\`\n` +
        `💰 Saldo Tetap: *Rp${Number(userInfo.saldo || 0).toLocaleString('id-ID')}*\n` +
        `📊 Total Akun VPN: *${totalRows}* (Paid: *${stats.paid || 0}* | Trial: *${stats.trial || 0}*)\n\n`;

      const kb = [];
      if (!rows || rows.length === 0) {
        header += '_User ini belum memiliki akun VPN yang tercatat._\n';
      } else {
        rows.forEach((r, idx) => {
          const num = offset + idx + 1;
          const isTrial = Number(r.is_trial) === 1 || /^trial/i.test(r.username);
          const badge = isTrial ? 'TRIAL' : 'PAID';
          const isExp = Number(r.expired_at) <= now;
          const expStr = new Date(Number(r.expired_at) * 1000).toLocaleDateString('id-ID');

          header +=
            `${num}. \`${r.username}\` • *${r.protocol.toUpperCase()}* (${badge})${isExp ? ' [EXP]' : ''}\n` +
            `   └ 🖥️ ${r.nama_server || 'Srv #' + r.server_id} | ⏳ s/d ${expStr}\n`;

          kb.push([
            {
              text: `${num}. ${r.username} (${r.protocol.toUpperCase()} • ${badge})`,
              callback_data: `adm_acc_detail_${r.id}`,
            },
          ]);
        });
      }

      const navRow = [];
      if (curPage > 1) navRow.push({ text: '⬅️ Prev', callback_data: `adm_uacc_${uid}_${curPage - 1}` });
      if (curPage < totalPages) navRow.push({ text: 'Next ➡️', callback_data: `adm_uacc_${uid}_${curPage + 1}` });
      if (navRow.length > 0) kb.push(navRow);

      if (!isAdmin(uid)) {
        const controlRow = [];
        if (rStatus === 'blocked') {
          controlRow.push({ text: '✅ Unblock User', callback_data: `adm_usr_restore_${uid}` });
        } else {
          controlRow.push({ text: '🚫 Block User', callback_data: `adm_usr_restrict_${uid}_blocked` });
        }

        if (rStatus === 'kicked') {
          controlRow.push({ text: '✅ Aktifkan Lagi (Unkick)', callback_data: `adm_usr_restore_${uid}` });
        } else {
          controlRow.push({ text: '👢 Kick User', callback_data: `adm_usr_restrict_${uid}_kicked` });
        }
        kb.push(controlRow);
      }

      kb.push([{ text: '🔙 Kembali ke Daftar User', callback_data: 'adm_users_1_all' }]);
      kb.push([{ text: '🏠 Menu Admin', callback_data: 'admin_menu_back' }]);

      try {
        await ctx.editMessageText(header, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
      } catch (e) {
        await ctx.reply(header, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
      }
    }
  );
}

function registerAdminAccounts(bot) {
  ensureUserAccountsTable();
  ensureRestrictionTables();

  bot.action(/^adm_users_(\d+)_(all|member|reseller|restricted)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    return renderAdminUserList(ctx, Number(ctx.match[1]) || 1, ctx.match[2]);
  });

  bot.action(/^adm_uacc_(\d+)_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    return renderUserVpnAccountsForAdmin(ctx, Number(ctx.match[1]), Number(ctx.match[2]) || 1);
  });

  bot.action('adm_set_autokick', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    const ak = await getAutoKickConfig();
    userState[ctx.from.id] = { step: 'adm_input_autokick_days' };
    await ctx.reply(
      `⏱️ *PENGATURAN AUTO-KICK MEMBER TIDAK AKTIF*\n\n` +
      `Status saat ini: *${ak.days > 0 ? `${ak.days} Hari (Minimal ${ak.minTrx} Transaksi)` : 'NONAKTIF (0)'}*\n\n` +
      `Kirim format: \`<hari> <min_transaksi>\`\n` +
      `• Contoh \`30 1\` → wajib minimal *1 transaksi* dalam *30 hari*.\n` +
      `• Contoh \`14 2\` → wajib minimal *2 transaksi* dalam *14 hari*.\n` +
      `• Ketik \`0\` untuk mematikan Auto-Kick.\n\n` +
      `_(Saldo & akun VPN user yang di-kick tetap aman dan aktif.)_`,
      {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: [[{ text: '🔙 Batal', callback_data: 'adm_users_1_all' }]] },
      }
    );
  });

  bot.action(/^adm_usr_restrict_(\d+)_(blocked|kicked)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    const uid = Number(ctx.match[1]);
    const mode = ctx.match[2];
    if (isAdmin(uid)) return ctx.reply('⚠️ *Tidak dapat membatasi sesama Admin.*', { parse_mode: 'Markdown' });

    const label = mode === 'blocked' ? 'DIBLOKIR (BLOCK)' : 'DI-KICK (KICK)';
    const reason = mode === 'blocked' ? 'Diblokir oleh Admin' : 'Di-kick oleh Admin';

    db.run(
      `INSERT INTO user_restrictions (user_id, status, reason, action_by, updated_at)
       VALUES (?, ?, ?, ?, strftime('%s','now'))
       ON CONFLICT(user_id) DO UPDATE SET
         status = excluded.status,
         reason = excluded.reason,
         action_by = excluded.action_by,
         updated_at = excluded.updated_at`,
      [uid, mode, reason, ctx.from.id],
      async () => {
        await ctx.reply(
          `${mode === 'blocked' ? '🚫' : '👢'} *User ID \`${uid}\` berhasil ${label}.*\n` +
          `• Akses bot dikunci (wajib hubungi admin untuk aktivasi ulang).\n` +
          `• Saldo, detail akun, dan seluruh akun VPN tetap aman & aktif.`,
          {
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '🔙 Kembali ke Detail User', callback_data: `adm_uacc_${uid}_1` }]],
            },
          }
        );
      }
    );
  });

  bot.action(/^adm_usr_restore_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    const uid = Number(ctx.match[1]);
    const now = Math.floor(Date.now() / 1000);

    db.run('DELETE FROM user_restrictions WHERE user_id = ?', [uid], () => {
      db.run('UPDATE users SET last_active = ?, joined_at = ? WHERE user_id = ?', [now, now, uid], async () => {
        await ctx.reply(
          `✅ *Akses Bot User ID \`${uid}\` berhasil dipulihkan.*\nUser kini dapat menggunakan bot kembali secara normal.`,
          {
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '🔙 Kembali ke Detail User', callback_data: `adm_uacc_${uid}_1` }]],
            },
          }
        );
      });
    });
  });

  bot.action(/^adm_acc_detail_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    const accId = Number(ctx.match[1]);

    db.get(
      `SELECT u.*, s.nama_server, s.domain, s.domain_cf, s.auth
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.id = ?`,
      [accId],
      async (err, acc) => {
        if (err || !acc) {
          return ctx.reply('❌ *Data akun tidak ditemukan.*', { parse_mode: 'Markdown' });
        }

        const isTrial = Number(acc.is_trial) === 1 || /^trial/i.test(acc.username);
        const expStr = new Date(Number(acc.expired_at) * 1000).toLocaleString('id-ID');
        const createdStr = new Date(Number(acc.created_at || 0) * 1000).toLocaleString('id-ID');

        const msg =
          `🛠️ *DETAIL AKUN USER (ADMIN)*\n\n` +
          `• *Pemilik User ID:* \`${acc.user_id}\`\n` +
          `• *Username VPN:* \`${acc.username}\`\n` +
          `• *Protokol:* *${acc.protocol.toUpperCase()}*\n` +
          `• *Tipe Akun:* *${isTrial ? 'TRIAL' : 'PAID'}*\n` +
          `• *Server:* *${acc.nama_server || 'Server #' + acc.server_id}*\n` +
          `• *Dibuat:* \`${createdStr}\`\n` +
          `• *Expired:* \`${expStr}\``;

        const kb = [
          [{ text: '🔍 Cek Config & Kuota Real-Time', callback_data: `adm_acc_cfg_${acc.id}` }],
          [{ text: '🗑️ Hapus Akun (Server + DB)', callback_data: `adm_acc_del_confirm_${acc.id}` }],
          [{ text: '🔙 Kembali ke Akun User Ini', callback_data: `adm_uacc_${acc.user_id}_1` }],
        ];

        try {
          await ctx.editMessageText(msg, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        } catch (e) {
          await ctx.reply(msg, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        }
      }
    );
  });

  bot.action(/^adm_acc_cfg_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    const accId = Number(ctx.match[1]);

    db.get(
      `SELECT u.*, s.nama_server, s.domain, s.domain_cf, s.auth
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.id = ?`,
      [accId],
      async (err, acc) => {
        if (err || !acc || !acc.domain) {
          return ctx.reply('❌ *Akun atau server tidak ditemukan.*', { parse_mode: 'Markdown' });
        }
        const loading = await showLoading(ctx);
        try {
          const proto = String(acc.protocol).toLowerCase();
          const url = `http://${acc.domain}:5888/account/info?proto=${encodeURIComponent(proto)}&user=${encodeURIComponent(acc.username)}&auth=${acc.auth}`;
          const res = await axios.get(url, { timeout: 20000 });
          if (!res.data || res.data.status !== 'success') {
            throw new Error((res.data && res.data.message) || 'Akun sudah tidak aktif / expired di server.');
          }
          const d = res.data.data || {};
          if ((proto === 'ssh' || proto === 'noobz') && acc.password) {
            d.password = acc.password;
          }
          const header =
            `🛠️ *ADMIN CHECK CONFIG*\n` +
            `👤 Pemilik ID: \`${acc.user_id}\`\n` +
            `🖥️ Server: *${acc.nama_server}*\n` +
            `📊 Terpakai: \`${d.used_quota || '0 GB'}\` | Sisa: \`${d.rem_quota || d.quota}\``;
          const body = buildAccountMessage(proto, acc, d);
          await ctx.reply(`${header}${body}`, {
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '🔙 Kembali ke Detail Akun', callback_data: `adm_acc_detail_${acc.id}` }]],
            },
          });
        } catch (e) {
          await ctx.reply(`❌ *Gagal cek config server:* ${e.message}`, { parse_mode: 'Markdown' });
        } finally {
          clearInterval(loading.intervalId);
          try { await ctx.telegram.deleteMessage(ctx.chat.id, loading.messageId); } catch (e) {}
        }
      }
    );
  });

  bot.action(/^adm_acc_del_confirm_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    const accId = Number(ctx.match[1]);

    db.get('SELECT * FROM user_vpn_accounts WHERE id = ?', [accId], async (err, acc) => {
      if (err || !acc) {
        return ctx.reply('❌ *Akun tidak ditemukan.*', { parse_mode: 'Markdown' });
      }
      await ctx.editMessageText(
        `⚠️ *KONFIRMASI HAPUS AKUN*\n\n` +
        `Yakin ingin menghapus akun \`${acc.username}\` (*${acc.protocol.toUpperCase()}*) milik User ID \`${acc.user_id}\` dari server dan database bot?`,
        {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '✅ Ya, Hapus Permanen', callback_data: `adm_acc_del_exec_${acc.id}` },
                { text: '❌ Batal', callback_data: `adm_acc_detail_${acc.id}` },
              ],
            ],
          },
        }
      );
    });
  });

  bot.action(/^adm_acc_del_exec_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!isAdmin(ctx.from.id)) return;
    const accId = Number(ctx.match[1]);

    db.get(
      `SELECT u.*, s.domain, s.auth
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.id = ?`,
      [accId],
      async (err, acc) => {
        if (err || !acc) {
          return ctx.reply('❌ *Akun tidak ditemukan.*', { parse_mode: 'Markdown' });
        }
        const loading = await showLoading(ctx);
        const ownerId = acc.user_id;
        let serverNote = 'Dihapus dari database bot';
        try {
          const delPath = getDeleteEndpoint(acc.protocol);
          if (delPath && acc.domain && acc.auth) {
            const url = `http://${acc.domain}:5888/${delPath}?user=${encodeURIComponent(acc.username)}&auth=${acc.auth}`;
            const res = await axios.get(url, { timeout: 15000 }).catch(() => null);
            if (res && res.data && res.data.status === 'success') {
              serverNote = 'Berhasil dihapus dari Server VPS & Database Bot';
            } else {
              serverNote = 'Dihapus dari Database Bot (akun sudah tidak ada di server)';
            }
          }
          db.run('DELETE FROM user_vpn_accounts WHERE id = ?', [acc.id]);
          await ctx.reply(
            `✅ *Akun \`${acc.username}\` (${acc.protocol.toUpperCase()}) dihapus.*\n_${serverNote}_`,
            {
              parse_mode: 'Markdown',
              reply_markup: {
                inline_keyboard: [[{ text: '🔙 Kembali ke Akun User Ini', callback_data: `adm_uacc_${ownerId}_1` }]],
              },
            }
          );
        } finally {
          clearInterval(loading.intervalId);
          try { await ctx.telegram.deleteMessage(ctx.chat.id, loading.messageId); } catch (e) {}
        }
      }
    );
  });
}

module.exports = {
  registerAdminAccounts,
  renderAdminUserList,
  renderUserVpnAccountsForAdmin,
  getUserRestriction,
  touchUserActivity,
  setAutoKickConfig,
  getAutoKickConfig,
  runAutoKickInactiveUsers,
};
