const axios = require('axios');
const { db, adminIds, userState } = require('../src/config');
const { showLoading } = require('../src/utils');
const { buildAccountMessage } = require('./create');

function ensureUserAccountsTable() {
  db.run(`
    CREATE TABLE IF NOT EXISTS user_vpn_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      server_id INTEGER NOT NULL,
      protocol TEXT NOT NULL,
      username TEXT NOT NULL,
      password TEXT DEFAULT '',
      is_trial INTEGER DEFAULT 0,
      expired_at INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s','now')),
      UNIQUE(server_id, protocol, username)
    )
  `);
}

function saveUserVpnAccount({ userId, serverId, protocol, username, password = '', isTrial = 0, expDays = 1 }) {
  ensureUserAccountsTable();
  const expEpoch = Math.floor(Date.now() / 1000) + Math.max(1, Number(expDays || 1)) * 86400;
  db.run(
    `INSERT INTO user_vpn_accounts (user_id, server_id, protocol, username, password, is_trial, expired_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(server_id, protocol, username) DO UPDATE SET
       user_id = excluded.user_id,
       password = CASE WHEN excluded.password != '' THEN excluded.password ELSE user_vpn_accounts.password END,
       is_trial = excluded.is_trial,
       expired_at = excluded.expired_at`,
    [userId, Number(serverId), String(protocol).toLowerCase(), username, password || '', isTrial ? 1 : 0, expEpoch]
  );
}

function extendUserVpnAccount({ userId, serverId, protocol, username, addDays = 1 }) {
  ensureUserAccountsTable();
  const now = Math.floor(Date.now() / 1000);
  const addSecs = Math.max(1, Number(addDays || 1)) * 86400;
  db.get(
    'SELECT id, expired_at FROM user_vpn_accounts WHERE server_id = ? AND protocol = ? AND username = ?',
    [Number(serverId), String(protocol).toLowerCase(), username],
    (err, row) => {
      if (row) {
        const base = Number(row.expired_at) > now ? Number(row.expired_at) : now;
        db.run('UPDATE user_vpn_accounts SET expired_at = ? WHERE id = ?', [base + addSecs, row.id]);
      } else {
        saveUserVpnAccount({ userId, serverId, protocol, username, isTrial: 0, expDays: addDays });
      }
    }
  );
}

function updateSwitchedVpnAccount({ userId, serverId, fromProto, toProto, username, newPassword = '' }) {
  ensureUserAccountsTable();
  db.get(
    'SELECT * FROM user_vpn_accounts WHERE server_id = ? AND protocol = ? AND username = ?',
    [Number(serverId), String(fromProto).toLowerCase(), username],
    (err, row) => {
      if (row) {
        db.run(
          'UPDATE user_vpn_accounts SET protocol = ?, password = ? WHERE id = ?',
          [String(toProto).toLowerCase(), newPassword || row.password || '', row.id]
        );
      } else {
        saveUserVpnAccount({ userId, serverId, protocol: toProto, username, password: newPassword, isTrial: 0, expDays: 1 });
      }
    }
  );
}

function verifyAccountOwnership({ userId, serverId, protocol, username, requirePaid = false }) {
  ensureUserAccountsTable();
  return new Promise((resolve) => {
    const isAdmin = adminIds.includes(Number(userId));
    db.get(
      'SELECT * FROM user_vpn_accounts WHERE server_id = ? AND protocol = ? AND username = ?',
      [Number(serverId), String(protocol).toLowerCase(), username],
      (err, row) => {
        if (err) {
          return resolve({ ok: false, reason: '❌ Gagal memeriksa kepemilikan akun.' });
        }
        if (!row) {
          if (isAdmin) {
            if (requirePaid && /^trial/i.test(username)) {
              return resolve({ ok: false, reason: '❌ *Akun Trial tidak dapat mengganti protokol.*' });
            }
            return resolve({ ok: true, account: null });
          }
          return resolve({
            ok: false,
            reason: '❌ *Akses Ditolak!* Akun ini tidak terdaftar di daftar akun Anda.',
          });
        }
        if (!isAdmin && Number(row.user_id) !== Number(userId)) {
          return resolve({
            ok: false,
            reason: '❌ *Akses Ditolak!* Anda hanya dapat mengelola akun VPN milik Anda sendiri.',
          });
        }
        if (requirePaid && (Number(row.is_trial) === 1 || /^trial/i.test(username))) {
          return resolve({
            ok: false,
            reason: '❌ *Akun Trial tidak dapat mengganti protokol.* Silakan gunakan akun reguler (Paid).',
          });
        }
        return resolve({ ok: true, account: row });
      }
    );
  });
}

async function fetchAccountConfigText(accRow, serverRow) {
  const domain = serverRow.domain;
  const auth = serverRow.auth;
  const proto = String(accRow.protocol).toLowerCase();
  const username = accRow.username;
  const url = `http://${domain}:5888/account/info?proto=${encodeURIComponent(proto)}&user=${encodeURIComponent(username)}&auth=${auth}`;

  const response = await axios.get(url, { timeout: 20000 });
  if (!response.data || response.data.status !== 'success') {
    throw new Error((response.data && response.data.message) || 'Akun tidak ditemukan / sudah expired di server.');
  }

  const d = response.data.data || {};
  if ((proto === 'ssh' || proto === 'noobz') && accRow.password) {
    d.password = accRow.password;
  }

  const header =
    `🔍 *DETAIL CONFIG AKUN*\n` +
    `🖥️ Server: *${serverRow.nama_server}*\n` +
    `📦 Tipe: *${Number(accRow.is_trial) === 1 ? 'TRIAL' : 'PAID'}*\n` +
    `📊 Terpakai: \`${d.used_quota || '0 GB'}\` | Sisa: \`${d.rem_quota || d.quota}\``;

  const detailBody = buildAccountMessage(proto, serverRow, d);
  return `${header}${detailBody}`;
}

function registerUserAccounts(bot) {
  ensureUserAccountsTable();

  bot.action('menu_my_accounts', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const userId = ctx.from.id;
    const now = Math.floor(Date.now() / 1000);

    db.all(
      `SELECT u.*, s.nama_server
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.user_id = ? AND u.expired_at > ?
       ORDER BY u.id DESC`,
      [userId, now - 86400],
      async (err, rows) => {
        if (err) {
          return ctx.reply('❌ *Gagal memuat daftar akun Anda.*', { parse_mode: 'Markdown' });
        }
        if (!rows || rows.length === 0) {
          const emptyMsg =
            '📋 *DAFTAR AKUN VPN ANDA*\n\n' +
            '_Anda belum memiliki akun VPN aktif yang tercatat._\n' +
            'Silakan buat akun baru melalui menu *Buat Akun*.';
          const kb = [[{ text: '✏️ Buat Akun', callback_data: 'service_create' }], [{ text: '🔙 Menu Utama', callback_data: 'send_main_menu' }]];
          try {
            return await ctx.editMessageText(emptyMsg, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
          } catch (e) {
            return await ctx.reply(emptyMsg, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
          }
        }

        let text = `📋 *DAFTAR AKUN VPN ANDA (${rows.length})*\n_Pilih akun di bawah untuk Cek Config, Renew, atau Ganti Protokol:_\n\n`;
        const kb = [];
        rows.forEach((r, idx) => {
          const badge = Number(r.is_trial) === 1 ? 'TRIAL' : 'PAID';
          const expStr = new Date(Number(r.expired_at) * 1000).toLocaleDateString('id-ID');
          text += `${idx + 1}. \`${r.username}\` • *${r.protocol.toUpperCase()}* (${badge})\n   └ 🖥️ ${r.nama_server || 'Server #' + r.server_id} | ⏳ s/d ${expStr}\n`;
          kb.push([
            {
              text: `🔍 ${r.username} (${r.protocol.toUpperCase()} - ${badge})`,
              callback_data: `myacc_detail_${r.id}`,
            },
          ]);
        });
        kb.push([{ text: '🔙 Menu Utama', callback_data: 'send_main_menu' }]);

        try {
          await ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        } catch (e) {
          await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        }
      }
    );
  });

  bot.action(/^myacc_detail_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const accId = Number(ctx.match[1]);
    const userId = ctx.from.id;

    db.get(
      `SELECT u.*, s.nama_server, s.domain, s.domain_cf, s.auth
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.id = ? AND u.user_id = ?`,
      [accId, userId],
      async (err, acc) => {
        if (err || !acc) {
          return ctx.reply('❌ *Akun tidak ditemukan atau bukan milik Anda.*', { parse_mode: 'Markdown' });
        }

        const isTrial = Number(acc.is_trial) === 1 || /^trial/i.test(acc.username);
        const expStr = new Date(Number(acc.expired_at) * 1000).toLocaleString('id-ID');
        const infoText =
          `👤 *KELOLA AKUN VPN*\n\n` +
          `• *Username:* \`${acc.username}\`\n` +
          `• *Protokol:* *${acc.protocol.toUpperCase()}*\n` +
          `• *Status Paket:* *${isTrial ? 'TRIAL (Gratis)' : 'PAID (Reguler)'}*\n` +
          `• *Server:* *${acc.nama_server || 'Server #' + acc.server_id}*\n` +
          `• *Estimasi Expired:* \`${expStr}\`\n\n` +
          `Pilih tindakan untuk akun ini:`;

        const kb = [
          [{ text: '🔍 Cek Config & Link', callback_data: `myacc_cfg_${acc.id}` }],
        ];
        if (!isTrial) {
          kb.push([
            { text: '♻️ Renew Akun', callback_data: `myacc_renew_${acc.id}` },
            { text: '🔄 Ganti Protokol', callback_data: `myacc_switch_${acc.id}` },
          ]);
        }
        kb.push([{ text: '🔙 Kembali ke List Akun', callback_data: 'menu_my_accounts' }]);

        try {
          await ctx.editMessageText(infoText, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        } catch (e) {
          await ctx.reply(infoText, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        }
      }
    );
  });

  bot.action(/^myacc_cfg_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const accId = Number(ctx.match[1]);
    const userId = ctx.from.id;

    db.get(
      `SELECT u.*, s.nama_server, s.domain, s.domain_cf, s.auth
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.id = ? AND u.user_id = ?`,
      [accId, userId],
      async (err, acc) => {
        if (err || !acc || !acc.domain) {
          return ctx.reply('❌ *Akun atau server tidak ditemukan.*', { parse_mode: 'Markdown' });
        }
        const loading = await showLoading(ctx);
        try {
          const cfgText = await fetchAccountConfigText(acc, acc);
          await ctx.reply(cfgText, {
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '🔙 Kembali ke List Akun', callback_data: 'menu_my_accounts' }]],
            },
          });
        } catch (e) {
          await ctx.reply(`❌ *Gagal mengambil config:* ${e.message}`, { parse_mode: 'Markdown' });
        } finally {
          clearInterval(loading.intervalId);
          try { await ctx.telegram.deleteMessage(ctx.chat.id, loading.messageId); } catch (e) {}
        }
      }
    );
  });

  bot.action(/^myacc_switch_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const accId = Number(ctx.match[1]);
    const userId = ctx.from.id;

    db.get('SELECT * FROM user_vpn_accounts WHERE id = ? AND user_id = ?', [accId, userId], async (err, acc) => {
      if (err || !acc) {
        return ctx.reply('❌ *Akun tidak ditemukan atau bukan milik Anda.*', { parse_mode: 'Markdown' });
      }
      if (Number(acc.is_trial) === 1 || /^trial/i.test(acc.username)) {
        return ctx.reply('❌ *Akun Trial tidak dapat mengganti protokol.*', { parse_mode: 'Markdown' });
      }

      const fromProto = String(acc.protocol).toLowerCase();
      userState[userId] = {
        step: 'switch_to',
        serverId: String(acc.server_id),
        fromProto,
        presetUsername: acc.username,
      };

      const allProtos = [
        { key: 'ssh', label: 'SSH' },
        { key: 'noobz', label: 'NoobzVPN' },
        { key: 'vmess', label: 'VMess' },
        { key: 'vless', label: 'VLESS' },
        { key: 'trojan', label: 'Trojan' },
      ].filter((p) => p.key !== fromProto);

      const kb = [];
      for (let i = 0; i < allProtos.length; i += 2) {
        const row = [{ text: allProtos[i].label, callback_data: `switch_to_${allProtos[i].key}` }];
        if (allProtos[i + 1]) row.push({ text: allProtos[i + 1].label, callback_data: `switch_to_${allProtos[i + 1].key}` });
        kb.push(row);
      }
      kb.push([{ text: '🔙 Batal', callback_data: `myacc_detail_${acc.id}` }]);

      await ctx.editMessageText(
        `🔄 *GANTI PROTOKOL AKUN*\n` +
        `👤 Username: \`${acc.username}\`\n` +
        `📤 Protokol Asal: *${fromProto.toUpperCase()}*\n\n` +
        `Pilih *Protokol Tujuan*:`,
        { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } }
      );
    });
  });

  bot.action(/^myacc_renew_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const accId = Number(ctx.match[1]);
    const userId = ctx.from.id;

    db.get(
      `SELECT u.*, s.nama_server, s.harga, s.harga_mingguan, s.harga_bulanan
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.id = ? AND u.user_id = ?`,
      [accId, userId],
      async (err, acc) => {
        if (err || !acc) {
          return ctx.reply('❌ *Akun tidak ditemukan atau bukan milik Anda.*', { parse_mode: 'Markdown' });
        }
        if (Number(acc.is_trial) === 1 || /^trial/i.test(acc.username)) {
          return ctx.reply('❌ *Akun Trial tidak dapat diperpanjang.*', { parse_mode: 'Markdown' });
        }

        const state = {
          step: `select_durasi_renew_${acc.protocol}`,
          serverId: String(acc.server_id),
          type: String(acc.protocol).toLowerCase(),
          action: 'renew',
          username: acc.username,
        };
        userState[userId] = state;

        const hDay = Number(acc.harga || 0);
        const hWeek = Number(acc.harga_mingguan) > 0 ? Number(acc.harga_mingguan) : hDay * 7;
        const hMonth = Number(acc.harga_bulanan) > 0 ? Number(acc.harga_bulanan) : hDay * 30;

        await ctx.reply(
          `♻️ *RENEW AKUN ${acc.protocol.toUpperCase()}*\n` +
          `👤 Username: \`${acc.username}\` (${acc.nama_server || ''})\n\n` +
          `⏳ *Pilih Paket Masa Aktif:*\n` +
          `📅 *Harian:* Rp ${hDay.toLocaleString('id-ID')}/hari\n` +
          `📆 *Mingguan:* Rp ${hWeek.toLocaleString('id-ID')}/minggu\n` +
          `🗓️ *Bulanan:* Rp ${hMonth.toLocaleString('id-ID')}/bulan`,
          {
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '📅 Harian', callback_data: 'durasi_mode_harian' },
                  { text: '📆 Mingguan', callback_data: 'durasi_mode_mingguan' },
                  { text: '🗓️ Bulanan', callback_data: 'durasi_mode_bulanan' },
                ],
              ],
            },
          }
        );
      }
    );
  });
}

module.exports = {
  ensureUserAccountsTable,
  saveUserVpnAccount,
  extendUserVpnAccount,
  updateSwitchedVpnAccount,
  verifyAccountOwnership,
  registerUserAccounts,
};
