const { handleTopupUpgrade } = require('./resellerCycle');
const fs = require("fs");
const axios = require('axios');
const QRCode = require('qrcode');
const {
  db,
  logger,
  vars,
  NAMA_STORE,
  DATA_QRIS,
  DATA_QRIS_DANA,
  DANA_MUTASI_URL,
  GROUP_USERNAME,
  primaryAdminId,
  loadButtonConfig,
  lastMenus,
} = require('./config');
const {
  generateRandomAmount,
  generateDynamicQRIS,
  extractNominalFromText,
  updateUserBalance,
  getBotGroupData,
} = require('./utils');

let lastRequestTime = 0;
const requestInterval = 1000;
const EXPIRE_MS = 10 * 60 * 1000;

function loadPendingDepositsFromDb() {
  db.all('SELECT * FROM pending_deposits WHERE status = "pending"', [], (err, rows) => {
    if (err) {
      logger.error('Gagal load pending_deposits:', err.message);
      return;
    }
    rows.forEach((row) => {
      global.pendingDeposits[row.unique_code] = {
        amount: row.amount,
        originalAmount: row.original_amount,
        userId: row.user_id,
        username: row.username,
        timestamp: row.timestamp,
        status: row.status,
        qrMessageId: row.qr_message_id,
      };
    });
    logger.info(`Pending topup DANA loaded: ${Object.keys(global.pendingDeposits).length}`);
  });

  db.all('SELECT * FROM pending_vpn_orders WHERE status = "pending"', [], (err, rows) => {
    if (err) {
      logger.error('Gagal load pending_vpn_orders:', err.message);
      return;
    }
    rows.forEach((row) => {
      global.pendingVpnOrders[row.unique_code] = {
        uniqueCode: row.unique_code,
        userId: row.user_id,
        username: row.username,
        serverId: row.server_id,
        vpnType: row.vpn_type,
        actionType: row.action_type,
        vpnUsername: row.vpn_username,
        vpnPassword: row.vpn_password,
        exp: row.exp,
        baseAmount: row.base_amount,
        payAmount: row.pay_amount,
        timestamp: row.timestamp,
        status: row.status,
        qrMessageId: row.qr_message_id,
      };
    });
    logger.info(`Pending VPN QRIS orders loaded: ${Object.keys(global.pendingVpnOrders).length}`);
  });
}

function insertPendingDeposit(uniqueCode, userId, username, finalAmount, originalAmount, qrMessageId) {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO pending_deposits (unique_code, user_id, username, amount, original_amount, timestamp, status, qr_message_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [uniqueCode, userId, username, finalAmount, originalAmount, Date.now(), 'pending', qrMessageId],
      (err) => (err ? reject(err) : resolve())
    );
  });
}

function deletePendingDeposit(uniqueCode) {
  return new Promise((resolve) => {
    db.run('DELETE FROM pending_deposits WHERE unique_code = ?', [uniqueCode], () => resolve());
  });
}

function logTopup(user_id, username, amount, method) {
  db.run(
    'INSERT INTO topup_log (user_id, username, amount, method, waktu) VALUES (?, ?, ?, ?, ?)',
    [user_id, username || '', amount, method, new Date().toISOString()],
    (err) => {
      if (err) logger.error('❌ Gagal insert ke topup_log:', err.message);
        if (typeof bot !== 'undefined' && typeof db !== 'undefined' && typeof user_id !== 'undefined' && typeof amount !== 'undefined') { handleTopupUpgrade(bot, db, user_id, amount, adminIds); }
      else logger.info(`✅ Log Topup: ${user_id} - ${username} - Rp${amount} - ${method}`);
    }
  );
}

function prosesBonusTopUp(bot, user_id, username, original_amount) {
  return new Promise((resolve) => {
    db.get('SELECT * FROM bonus_config WHERE id = 1', (err, config) => {
      if (err || !config) return resolve();

      if (config.enabled && original_amount >= config.min_topup) {
        const bonus = Math.floor(original_amount * config.bonus_percent / 100);
        db.run('UPDATE users SET saldo = saldo + ? WHERE user_id = ?', [bonus, user_id], (err2) => {
          if (err2) return resolve();
          db.run(
            'INSERT INTO bonus_log (user_id, username, amount, bonus, timestamp) VALUES (?, ?, ?, ?, ?)',
            [user_id, username || '', original_amount, bonus, new Date().toISOString()],
            () => {
              bot.telegram.sendMessage(
                user_id,
                `🎁 *Bonus Top Up!* Kamu dapat saldo tambahan *Rp${bonus.toLocaleString('id-ID')}* (${config.bonus_percent}%)`,
                { parse_mode: 'Markdown' }
              ).catch(() => {});
              resolve();
            }
          );
        });
      } else {
        resolve();
      }
    });
  });
}

async function sendPaymentSuccessNotificationByUserId(bot, userId, deposit, currentBalance, username = "Tidak tersedia") {
  try {
    const safeUser = String(username || "Tidak tersedia").replace(/[<>&]/g, "");
    const hasBonus = deposit.bonus && deposit.bonus > 0 && deposit.bonus_percent;
    const bonusLine = hasBonus
      ? `🎁 Bonus           : Rp${(deposit.bonus || 0).toLocaleString("id-ID")} (${deposit.bonus_percent || 0}%)\n`
      : "";

    const messageText =
`╭──────────────╮
   📦 <b>TOP UP BERHASIL</b> 📦
╰──────────────╯
<pre>
🏷️ Username        : @${safeUser}
🆔 ID              : ${userId}
💳 Metode          : ${deposit.method || "QRIS GoPay Merchant (Otomatis)"}
💰 Nominal Top Up  : Rp${deposit.amount.toLocaleString("id-ID")}
${bonusLine}💳 Saldo Sekarang  : Rp${currentBalance.toLocaleString("id-ID")}
</pre>
━━━━━━━━━━━━━━
✨ Terima kasih sudah melakukan Top Up ✨
━━━━━━━━━━━━━━`;

    await bot.telegram.sendMessage(userId, messageText, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "💸 Top Up", callback_data: "menu_topup" },
            { text: "📝 Menu Utama", callback_data: "send_main_menu" },
          ],
        ],
      },
    });

    if (deposit.qrMessageId) {
      try {
        await bot.telegram.deleteMessage(userId, deposit.qrMessageId);
      } catch (e) {}
    }

    const group = getBotGroupData();
    if (group) {
      try {
        await axios.post(`https://api.telegram.org/bot${group.keyGroup}/sendMessage`, {
          chat_id: group.chatId,
          text: messageText.replace(/Saldo Sekarang\s*:\s*Rp[\d.,]+/, 'Saldo Sekarang  : Rp******'),
          parse_mode: "HTML",
        });
      } catch (err) {
        logger.warn(`❗ Gagal kirim notif topup ke grup: ${err.response?.data?.description || err.message}`);
      }
    }

    return true;
  } catch (error) {
    logger.error("❌ Error sending payment notification:", error.message);
    return false;
  }
}

function getLiveQrisDana() {
  try {
    const fs = require('fs');
    const path = require('path');
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.vars.json'), 'utf8'));
    return String(raw.DATA_QRIS_DANA || '').trim();
  } catch (e) {
    return String(DATA_QRIS_DANA || '').trim();
  }
}

async function processDepositDana(ctx, amount, qrisMode = 'normal') {
  const currentTime = Date.now();
  const userId = ctx.from.id;

  if (global.depositState?.[userId]?.generating) {
    return ctx.reply('⚠️ Sedang memproses QRIS Anda, mohon tunggu sebentar...');
  }

  if (currentTime - lastRequestTime < requestInterval) {
    return ctx.reply('⚠️ *Terlalu banyak permintaan. Silahkan tunggu sebentar sebelum mencoba lagi.*', { parse_mode: 'Markdown' });
  }
  lastRequestTime = currentTime;

  const uniqueCode = `topup-${userId}-${currentTime}`;
  const finalAmount = generateRandomAmount(parseInt(amount, 10));
  global.pendingDeposits ??= {};
  global.depositState[userId] = { generating: true };

  try {
    const rawQrisStr = qrisMode === 'dana' ? getLiveQrisDana() : DATA_QRIS;
    if (!rawQrisStr) {
      delete global.depositState[userId];
      return ctx.reply('⚠️ Payload QRIS belum dikonfigurasi oleh Admin.');
    }
    const dynamicQris = generateDynamicQRIS(rawQrisStr, finalAmount);
    const qrBuffer = await QRCode.toBuffer(dynamicQris, { width: 420, margin: 2 });

    let adminUrl = primaryAdminId ? `tg://user?id=${primaryAdminId}` : 'https://t.me';
    try {
      if (primaryAdminId) {
        const admChat = await ctx.telegram.getChat(primaryAdminId);
        if (admChat?.username) adminUrl = `https://t.me/${admChat.username}`;
      }
    } catch (e) {}
    const caption = [
      qrisMode === 'dana' ? '\uD83C\uDFF7\uFE0F *QRIS BISNIS DANA*' : '\uD83D\uDCB3 *QRIS NORMAL (CEK MANUAL ADMIN)*',
      '\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501',
      `\uD83D\uDCB5 Nominal Transfer: *Rp ${finalAmount.toLocaleString('id-ID')}*`,
      `\uD83D\uDC8E Saldo Diterima: *Rp ${parseInt(amount, 10).toLocaleString('id-ID')}*`,
      '\u23F3 Batas Waktu: *10 Menit*',
      '\u26A0\uFE0F Transfer *HARUS SESUAI NOMINAL* (termasuk 3 digit unik)',
      '',
      '\uD83D\uDCCC *Metode: Cek Manual Admin*',
      'Setelah transfer, klik *\uD83D\uDCE9 Kirim Bukti TF ke Admin* di bawah.',
      '\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501',
      `\uD83C\uDF10 Dikelola oleh *${NAMA_STORE}*`,
    ].join('\n');
    const buttons = [[{ text: '\uD83D\uDCE9 Kirim Bukti TF ke Admin', url: adminUrl }]];
    if (GROUP_USERNAME) buttons.push([{ text: '\uD83D\uDCE2 Join Channel', url: `https://t.me/${GROUP_USERNAME}` }]);
    buttons.push([{ text: '\u274C Batal Topup', callback_data: `batal_topup_${uniqueCode}` }]);
    const qrMessage = await ctx.replyWithPhoto(
      { source: qrBuffer },
      {
        caption,
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: buttons },
      }
    );

    global.pendingDeposits[uniqueCode] = {
      amount: finalAmount,
      originalAmount: parseInt(amount, 10),
      userId,
      username: ctx.from.username || `user_${userId}`,
      timestamp: Date.now(),
      status: 'pending',
      qrMessageId: qrMessage.message_id,
    };

    
    if (primaryAdminId) {
      ctx.telegram.sendMessage(
        primaryAdminId,
        `🔔 <b>TAGIHAN TOPUP QRIS BARU</b>\n\n` +
        `👤 User: @${ctx.from.username || 'user'} (<code>${userId}</code>)\n` +
        `💵 Nominal Transfer: <b>Rp${finalAmount.toLocaleString('id-ID')}</b>\n` +
        `💎 Saldo Masuk: <b>Rp${parseInt(amount, 10).toLocaleString('id-ID')}</b>\n\n` +
        `⚡ Perintah <code>curl</code> verifikasi:\n<code></code>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: `✅ Verifikasi Rp${finalAmount.toLocaleString('id-ID')}`, callback_data: `verif_dana_${finalAmount}` }],
            ],
          },
        }
      ).catch(() => {});
    }

    await insertPendingDeposit(
      uniqueCode,
      userId,
      ctx.from.username || `user_${userId}`,
      finalAmount,
      parseInt(amount, 10),
      qrMessage.message_id
    );
  } catch (error) {
    logger.error('❌ Kesalahan saat memproses deposit DANA:', error.message);
    await ctx.reply(`❌ *GAGAL!* ${error.message}`, { parse_mode: 'Markdown' });
  } finally {
    delete global.depositState[userId];
  }
}

async function completeTopupDeposit(bot, uniqueCode, deposit, txRef = '') {
  const txKey = txRef ? `${txRef}_${deposit.amount}` : `${uniqueCode}_${deposit.amount}`;
  if (global.processedTransactions.has(txKey)) return false;

  if (!deposit.username) {
    try {
      const telegramUser = await bot.telegram.getChat(deposit.userId);
      deposit.username = telegramUser.username || 'Tidak tersedia';
    } catch (e) {
      deposit.username = 'Tidak tersedia';
    }
  }

  try {
    await updateUserBalance(deposit.userId, Number(deposit.originalAmount));

    const config = await new Promise((resolve) => {
      db.get('SELECT * FROM bonus_config WHERE id = 1', (err, row) => resolve(err ? null : row));
    });

    if (config?.enabled && deposit.originalAmount >= config.min_topup) {
      deposit.bonus = Math.floor(deposit.originalAmount * config.bonus_percent / 100);
      deposit.bonus_percent = config.bonus_percent;
      await prosesBonusTopUp(bot, deposit.userId, deposit.username, deposit.originalAmount);
    } else {
      deposit.bonus = 0;
      deposit.bonus_percent = 0;
    }

    logTopup(deposit.userId, deposit.username, deposit.originalAmount, deposit.method || "QRIS GoPay Merchant (Otomatis)");

    const userBalance = await new Promise((resolve, reject) => {
      db.get('SELECT saldo FROM users WHERE user_id = ?', [deposit.userId], (err, row) => (err ? reject(err) : resolve(row)));
    });

    await sendPaymentSuccessNotificationByUserId(
      bot,
      deposit.userId,
      {
        amount: deposit.originalAmount,
        originalAmount: deposit.originalAmount,
        method: deposit.method || "QRIS GoPay Merchant (Otomatis)",
        bonus: deposit.bonus,
        bonus_percent: deposit.bonus_percent,
        qrMessageId: deposit.qrMessageId,
      },
      userBalance ? userBalance.saldo : deposit.originalAmount,
      deposit.username
    );

    global.processedTransactions.add(txKey);
    delete global.pendingDeposits[uniqueCode];
    await deletePendingDeposit(uniqueCode);
    return true;
  } catch (err) {
    logger.error('❌ Error completeTopupDeposit:', err.message);
    return false;
  }
}

// Dipanggil oleh webhook DANA Bisnis (/webhook/dana) maupun polling mutasi
async function handleDanaPaymentIncoming(bot, incomingAmount, rawInfo = '', txRef = '') {
  const nominal = extractNominalFromText(incomingAmount);
  if (!nominal || nominal <= 0) {
    return { matched: false, reason: 'Nominal tidak terbaca', nominal: 0 };
  }

  logger.info(`📥 Mutasi QRIS DANA masuk: Rp${nominal} (${rawInfo.slice(0, 80)})`);

  // 1. Cek kecocokan di pending Topup Saldo
  for (const [uniqueCode, deposit] of Object.entries(global.pendingDeposits || {})) {
    if (deposit.status === 'pending' && Number(deposit.amount) === nominal) {
      const ok = await completeTopupDeposit(bot, uniqueCode, deposit, txRef);
      if (ok) {
        return { matched: true, type: 'topup', uniqueCode, userId: deposit.userId, nominal };
      }
    }
  }

  // 2. Cek kecocokan di pending Checkout VPN Langsung (Saldo 0)
  for (const [uniqueCode, order] of Object.entries(global.pendingVpnOrders || {})) {
    if (order.status === 'pending' && Number(order.payAmount) === nominal) {
      const { fulfillDirectVpnQrisOrder } = require('./vpnService');
      const ok = await fulfillDirectVpnQrisOrder(bot, uniqueCode, 'QRIS Bisnis DANA (Otomatis)');
      if (ok) {
        return { matched: true, type: 'vpn_order', uniqueCode, userId: order.userId, nominal };
      }
    }
  }

  if (primaryAdminId) {
    const activeList = Object.values(global.pendingDeposits || {})
      .map(d => `• User ${d.userId}: Rp${d.amount} (asal Rp${d.originalAmount})`)
      .join("\n") || "Tidak ada";
    bot.telegram.sendMessage(
      primaryAdminId,
      `⚠️ <b>MUTASI DANA MASUK (BELUM AUTO-MATCH)</b>\n\n` +
      `💵 Nominal Terbaca: <b>Rp${nominal.toLocaleString("id-ID")}</b>\n` +
      `📩 Teks Notif: <code>${String(rawInfo).replace(/[<>&]/g, "").slice(0, 200)}</code>\n\n` +
      `📋 Tagihan Pending Saat Ini:\n${activeList}\n\n` +
      `💡 Gunakan <code>/addsaldo USER_ID NOMINAL</code> jika perlu input manual.`,
      { parse_mode: "HTML" }
    ).catch(() => {});
  }
  return { matched: false, reason: "Tidak ada tagihan pending dengan nominal tersebut", nominal };
}

async function checkQRISStatus(bot) {
  try {
    const now = Date.now();

    // 1. Bersihkan Topup yang expired
    for (const [uniqueCode, deposit] of Object.entries(global.pendingDeposits || {})) {
      if (deposit.status !== 'pending') continue;
      if (now - deposit.timestamp > EXPIRE_MS) {
        try {
          if (deposit.qrMessageId) await bot.telegram.deleteMessage(deposit.userId, deposit.qrMessageId).catch(() => {});
          await bot.telegram.sendMessage(
            deposit.userId,
            '❌ *Topup QRIS Bisnis DANA Kedaluwarsa*\n\nWaktu pembayaran 10 menit telah habis. Silahkan klik Top Up lagi untuk membuat QR baru.',
            { parse_mode: 'Markdown' }
          ).catch(() => {});
        } finally {
          delete global.pendingDeposits[uniqueCode];
          await deletePendingDeposit(uniqueCode);
        }
      }
    }

    // 2. Bersihkan Checkout VPN QRIS yang expired
    for (const [uniqueCode, order] of Object.entries(global.pendingVpnOrders || {})) {
      if (order.status !== 'pending') continue;
      if (now - order.timestamp > EXPIRE_MS) {
        try {
          if (order.qrMessageId) await bot.telegram.deleteMessage(order.userId, order.qrMessageId).catch(() => {});
          await bot.telegram.sendMessage(
            order.userId,
            '❌ *Tagihan QRIS VPN Kedaluwarsa*\n\nWaktu pembayaran 10 menit telah habis. Silahkan ulangi pemesanan akun VPN.',
            { parse_mode: 'Markdown' }
          ).catch(() => {});
        } finally {
          delete global.pendingVpnOrders[uniqueCode];
          db.run('DELETE FROM pending_vpn_orders WHERE unique_code = ?', [uniqueCode]);
        }
      }
    }

    // 3. Opsional: Polling API Mutasi DANA jika DANA_MUTASI_URL diisi di .vars.json
    if (DANA_MUTASI_URL && (Object.keys(global.pendingDeposits).length > 0 || Object.keys(global.pendingVpnOrders).length > 0)) {
      const res = await axios.get(DANA_MUTASI_URL, { timeout: 8000 });
      const list = Array.isArray(res.data?.data) ? res.data.data : (Array.isArray(res.data) ? res.data : []);
      for (const tx of list) {
        const amt = tx.amount || tx.nominal || tx.kredit;
        const ref = tx.id || tx.reff || tx.issuer_reff || '';
        if (amt) {
          await handleDanaPaymentIncoming(bot, amt, JSON.stringify(tx), String(ref));
        }
      }
    }
  } catch (error) {
    logger.error('Error di checkQRISStatus DANA:', error.message);
  }
}

async function handleDepositState(ctx, userId, data) {
  const state = global.depositState[userId];
  if (!state) return;

  let currentAmount = state.amount || '';
  if (data === 'delete') {
    currentAmount = currentAmount.slice(0, -1);
  } else if (data === 'confirm') {
    if (!currentAmount || parseInt(currentAmount, 10) < 100) {
      return await ctx.answerCbQuery('⚠️ Nominal minimal top-up adalah Rp100!', { show_alert: true });
    }
    try { await ctx.deleteMessage(); } catch (e) {}
    const qrisMode = state.qrisMode || 'normal';
    delete global.depositState[userId];
    return processDepositDana(ctx, currentAmount, qrisMode);
  } else if (currentAmount.length < 10) {
    currentAmount += data;
  }

  global.depositState[userId].amount = currentAmount;
  try {
    await ctx.editMessageText(
      `💳 Topup Saldo QRIS Bisnis DANA\n━━━━━━━━━━━━━━━━━━━━━━\nNominal: *Rp ${currentAmount}*\n\nMinimal topup Rp 100`, { parse_mode: 'Markdown' }
    );
  } catch (e) {}
}

function registerTopup(bot) {

  bot.command(['verif', 'verifikasi'], async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    const nominal = (ctx.message.text.split(' ')[1] || '').replace(/[^\d]/g, '');
    if (!nominal) {
      return ctx.reply('Format: <code>/verif NOMINAL_UNIK</code>\nContoh: <code>/verif 10014</code>', { parse_mode: 'HTML' });
    }
    const res = await handleDanaPaymentIncoming(bot, nominal, 'Verifikasi Manual Admin', 'adm-' + Date.now());
    if (res.matched) {
      return ctx.reply(`✅ <b>Berhasil Diverifikasi!</b>\nTipe: ${res.type}\nUser ID: <code>${res.userId}</code>\nNominal: Rp${Number(nominal).toLocaleString('id-ID')}`, { parse_mode: 'HTML' });
    }
    return ctx.reply(`⚠️ Tidak ada tagihan pending dengan nominal <b>Rp${Number(nominal).toLocaleString('id-ID')}</b>.`, { parse_mode: 'HTML' });
  });

  bot.command('pending', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    const topups = Object.values(global.pendingDeposits || {}).filter(d => d.status === 'pending');
    const orders = Object.values(global.pendingVpnOrders || {}).filter(o => o.status === 'pending');

    if (topups.length === 0 && orders.length === 0) {
      return ctx.reply('📭 Tidak ada tagihan QRIS pending saat ini.');
    }

    let msg = '📋 <b>DAFTAR TAGIHAN QRIS PENDING</b>\n\n';
    for (const d of topups) {
      msg += `💰 <b>Topup Saldo</b> — User <code>${d.userId}</code> (@${d.username})\n` +
             `Transfer: <b>Rp${d.amount.toLocaleString('id-ID')}</b> (Saldo Rp${d.originalAmount.toLocaleString('id-ID')})\n` +
             `Verif Bot: <code>/verif ${d.amount}</code>\n` +
             `Verif Curl: <code>curl -s -X POST "http://127.0.0.1:5889/webhook/dana?secret=dana877secret" -d "text=${d.amount}"</code>\n\n`;
    }
    for (const o of orders) {
      msg += `🛒 <b>Order ${o.vpnType.toUpperCase()}</b> — User <code>${o.userId}</code> (@${o.username})\n` +
             `Transfer: <b>Rp${o.payAmount.toLocaleString('id-ID')}</b>\n` +
             `Verif Bot: <code>/verif ${o.payAmount}</code>\n` +
             `Verif Curl: <code>curl -s -X POST "http://127.0.0.1:5889/webhook/dana?secret=dana877secret" -d "text=${o.payAmount}"</code>\n\n`;
    }
    return ctx.reply(msg, { parse_mode: 'HTML' });
  });

  bot.action(/^verif_dana_(\d+)$/, async (ctx) => {
    const allowedAdmins = [Number(primaryAdminId), ...(Array.isArray(ADMIN) ? ADMIN.map(Number) : String(ADMIN || '').split(',').map(s => Number(s.trim())))].filter(Boolean);
    if (!allowedAdmins.includes(Number(ctx.from.id))) {
      return ctx.answerCbQuery('❌ Khusus Admin', { show_alert: true });
    }
    const nominal = ctx.match[1];
    await ctx.answerCbQuery('Memverifikasi...');
    const res = await handleDanaPaymentIncoming(bot, nominal, 'Verifikasi Tombol Admin', 'btn-' + Date.now());
    if (res.matched) {
      return ctx.editMessageText(
        `✅ <b>PEMBAYARAN DIVERIFIKASI</b>\nUser ID: <code>${res.userId}</code>\nNominal: <b>Rp${Number(nominal).toLocaleString('id-ID')}</b>`,
        { parse_mode: 'HTML' }
      ).catch(() => {});
    }
    return ctx.reply(`⚠️ Tagihan Rp${Number(nominal).toLocaleString('id-ID')} sudah diproses atau kedaluwarsa.`);
  });

  bot.action('topup_saldo_dana', async (ctx) => {
    const userId = ctx.from.id;
    const chatId = ctx.chat.id;
    try {
      await ctx.answerCbQuery().catch(() => {});
      if (!getLiveQrisDana()) {
        return ctx.reply('⚠️ QRIS Bisnis DANA belum diaktifkan oleh Admin.');
      }
      if (lastMenus[userId]) {
        try {
          await bot.telegram.deleteMessage(chatId, lastMenus[userId]);
          delete lastMenus[userId];
        } catch (e) {}
      }
      global.depositState[userId] = { action: 'request_amount_dana', amount: '', qrisMode: 'dana' };
      const sent = await ctx.reply(
        `💸 Topup Saldo QRIS Bisnis DANA\n━━━━━━━━━━━━━━━━━━━━━━\nNominal: *Rp 0*\n\nMinimal topup Rp 100\nKetik nominal top-up Anda:`,
        { parse_mode: 'Markdown' }
      );
      if (sent?.message_id) lastMenus[userId] = sent.message_id;
    } catch (err) {
      logger.error('❌ Error di topup_saldo_dana:', err);
    }
  });

  bot.command('setqrisdana', async (ctx) => {
    const fsMod = require('fs');
    const pathMod = require('path');
    const varsFile = pathMod.join(__dirname, '..', '.vars.json');
    let curVars = {};
    try { curVars = JSON.parse(fsMod.readFileSync(varsFile, 'utf8')); } catch (e) {}

    const allowedIds = String(curVars.USER_ID || curVars.ADMIN || primaryAdminId || '')
      .split(',')
      .map(s => Number(s.trim()))
      .filter(Boolean);
    if (!allowedIds.includes(Number(ctx.from.id))) {
      return ctx.reply('⚠️ Perintah ini khusus Admin.');
    }

    let payload = ctx.message.text.split(/\s+/).slice(1).join('').trim();
    const replyPhoto = ctx.message.reply_to_message?.photo;
    if (!payload && Array.isArray(replyPhoto) && replyPhoto.length > 0) {
      try {
        const Jimp = require('jimp');
        const jsQR = require('jsqr');
        const fileId = replyPhoto[replyPhoto.length - 1].file_id;
        const fileLink = await ctx.telegram.getFileLink(fileId);
        const img = await Jimp.read(fileLink.href || String(fileLink));
        const qr = jsQR(new Uint8ClampedArray(img.bitmap.data), img.bitmap.width, img.bitmap.height);
        if (!qr || !qr.data || !qr.data.startsWith('000201')) {
          return ctx.reply('⚠️ Gambar tidak terdeteksi sebagai QRIS yang valid.');
        }
        payload = qr.data.trim();
      } catch (err) {
        return ctx.reply(`⚠️ Gagal membaca gambar QRIS: ${err.message}`);
      }
    }

    if (!payload) {
      return ctx.reply(
        'Format: `/setqrisdana <STRING_QRIS_DANA>`\n' +
        'Ketik `/setqrisdana off` untuk menghapus string QRIS DANA dari `.vars.json`.',
        { parse_mode: 'Markdown' }
      );
    }

    if (payload.toLowerCase() === 'off' || payload.toLowerCase() === 'hapus') {
      delete curVars.DATA_QRIS_DANA;
      fsMod.writeFileSync(varsFile, JSON.stringify(curVars, null, 2));
      return ctx.reply('✅ `DATA_QRIS_DANA` dihapus dari `.vars.json`.', { parse_mode: 'Markdown' });
    }

    curVars.DATA_QRIS_DANA = payload;
    fsMod.writeFileSync(varsFile, JSON.stringify(curVars, null, 2));
    return ctx.reply('✅ `DATA_QRIS_DANA` berhasil disimpan ke `.vars.json` dan langsung aktif.', { parse_mode: 'Markdown' });
  });

  bot.command("tesdana", async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    const nominal = ctx.message.text.split(" ")[1];
    if (!nominal) return ctx.reply("Format: /tesdana <nominal_unik> (contoh: /tesdana 162)");
    const res = await handleDanaPaymentIncoming(bot, nominal, "Simulasi Admin", "sim-" + Date.now());
    return ctx.reply(`Hasil simulasi Rp${nominal}: ${JSON.stringify(res)}`);
  });
  bot.action('menu_topup', async (ctx) => {
    try {
      await ctx.answerCbQuery();
      try {
        if (ctx.callbackQuery?.message?.message_id) {
          await ctx.deleteMessage(ctx.callbackQuery.message.message_id);
        }
      } catch (err) {}

      let adminUsername = 'Admin';
      try {
        const adminChat = await bot.telegram.getChat(primaryAdminId);
        if (adminChat.username) adminUsername = adminChat.username;
      } catch (e) {}

      const storeName = vars?.NAMA_STORE || 'Z-STORE';
      const config = loadButtonConfig();
      const keyboard = [];
      const gopayOn = await new Promise((res) => db.get('SELECT show_gopay_button FROM ui_config WHERE id = 1', (e, r) => res(!e && r && r.show_gopay_button != null ? Number(r.show_gopay_button) === 1 : true)));
      if (gopayOn) keyboard.push([{ text: '🟢 QRIS GoPay Merchant (Cek Otomatis)', callback_data: 'menu_topup_gopay' }]);
      if (config.topup_saldo !== false) {
        keyboard.push([{ text: '💳 QRIS Normal (Cek Manual Admin)', callback_data: 'topup_saldo' }]);
      }
      if (getLiveQrisDana().length > 10) {
        keyboard.push([{ text: '💸 QRIS Bisnis DANA', callback_data: 'topup_saldo_dana' }]);
      }
      keyboard.push([{ text: '\uD83D\uDD19 Kembali ke Menu Utama', callback_data: 'send_main_menu' }]);
      const messageText =
        `💠 <b>${storeName} — TOP-UP SALDO</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<blockquote>Pilih metode pembayaran QRIS yang sesuai di bawah ini:</blockquote>\n\n` +
        `🟢 <b>QRIS GoPay Merchant (Otomatis)</b>\n` +
        `• Scan QRIS sesuai nominal tagihan, saldo masuk <b>otomatis 1–5 detik</b> tanpa konfirmasi manual.\n\n` +
        `💳 <b>QRIS Normal (Cek Manual Admin)</b>\n` +
        `• Scan QRIS sesuai nominal unik, lalu klik <b>📩 Kirim Bukti TF ke Admin</b> untuk verifikasi manual.\n\n` +
        `☎️ <b>Bantuan Admin:</b> <a href="https://t.me/${adminUsername}">@${adminUsername}</a>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━`;
      const sent = await ctx.reply(messageText, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: keyboard },
        disable_web_page_preview: true,
      });

      if (sent?.message_id) lastMenus[ctx.from.id] = sent.message_id;
    } catch (err) {
      logger.error('❌ Error di menu_topup:', err);
      await ctx.reply('⚠️ Gagal menampilkan menu TopUp. Silakan coba lagi.');
    }
  });
  bot.action('topup_saldo', async (ctx) => {
    const userId = ctx.from.id;
    const chatId = ctx.chat.id;
    try {
      await ctx.answerCbQuery();
      if (lastMenus[userId]) {
        try {
          await bot.telegram.deleteMessage(chatId, lastMenus[userId]);
          delete lastMenus[userId];
        } catch (e) {}
      }

      global.depositState[userId] = { action: 'request_amount_dana', amount: '', qrisMode: 'dana' };
      const sent = await ctx.reply(
`💳━━━━━━━━━━━━━━━━━━━━💳
      *Qʀɪꜱ ʙɪꜱɴɪꜱ ᴅᴀɴᴀ ᴛᴏᴘ-ᴜᴘ*
💳━━━━━━━━━━━━━━━━━━━━💳

⚡ *ꜱɪʟᴀʜᴋᴀɴ ᴋᴇᴛɪᴋ ɴᴏᴍɪɴᴀʟ ᴛᴏᴘ-ᴜᴘ*  
ʏᴀɴɢ ɪɴɢɪɴ ᴀɴᴅᴀ ɪꜱɪ ᴋᴇ ꜱᴀʟᴅᴏ ᴀᴋᴜɴ.  

💰 ᴍɪɴɪᴍᴀʟ ᴛᴏᴘ-ᴜᴘ: *Rp 100*  
🧾 ᴄᴏɴᴛᴏʜ: \`10000\``,
        {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [[{ text: '🔙 Kembali', callback_data: 'menu_topup' }]],
          },
        }
      );
      if (sent?.message_id) lastMenus[userId] = sent.message_id;
    } catch (error) {
      logger.error('❌ Kesalahan topup_saldo:', error);
      await ctx.reply('❌ *GAGAL! Terjadi kesalahan saat memproses permintaan Anda.*', { parse_mode: 'Markdown' });
    }
  });

  bot.action(/^batal_topup_(.+)$/, async (ctx) => {
    const uniqueCode = ctx.match[1];
    const deposit = global.pendingDeposits[uniqueCode];

    if (!deposit) {
      return ctx.answerCbQuery('Transaksi sudah tidak aktif atau telah dibatalkan.', { show_alert: true });
    }

    try {
      if (deposit.qrMessageId) {
        try { await bot.telegram.deleteMessage(deposit.userId, deposit.qrMessageId); } catch (e) {}
      }
      delete global.pendingDeposits[uniqueCode];
      await deletePendingDeposit(uniqueCode);
      await ctx.answerCbQuery('Topup dibatalkan.');

      await ctx.reply('❌ Topup QRIS Bisnis DANA telah dibatalkan.', {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Kembali ke Menu Top-up', callback_data: 'menu_topup' }]],
        },
      });
    } catch (e) {
      logger.error('Gagal batal topup:', e);
      await ctx.answerCbQuery('Gagal batal topup.', { show_alert: true });
    }
  });

  bot.on('text', async (ctx, next) => {
    const userId = ctx.from.id;
    const teks = ctx.message?.text?.trim();
    if (!teks || teks.startsWith('/')) return next();

    const depAction = global.depositState?.[userId]?.action;
    if (depAction === 'request_amount_dana') {
      const nominal = parseInt(teks.replace(/[^\d]/g, ''), 10);
      if (isNaN(nominal) || nominal < 100) {
        return ctx.reply('❌ *Nominal tidak valid. Minimal Rp100.*', { parse_mode: 'Markdown' });
      }

      const qrisMode = global.depositState?.[userId]?.qrisMode || 'normal';
      delete global.depositState[userId];
      try { await ctx.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id); } catch (e) {}

      if (lastMenus[userId]) {
        try {
          await ctx.telegram.deleteMessage(ctx.chat.id, lastMenus[userId]);
          delete lastMenus[userId];
        } catch (e) {}
      }

      await processDepositDana(ctx, nominal, qrisMode);
      return;
    }

    return next();
  });
}

module.exports = {
  registerTopup,
  loadPendingDepositsFromDb,
  checkQRISStatus,
  handleDanaPaymentIncoming,
  handleDepositState,
};
