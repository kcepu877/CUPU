const { getResellerCycleConfig, handleTopupUpgrade, updateResellerCycleConfig } = require('./resellerCycle');
const { db, logger, adminIds, userState } = require('./config');
const { getUsernameById } = require('./utils');

function resetUserSaldo(userId) {
  return new Promise((resolve, reject) => {
    db.run('UPDATE users SET saldo = 0 WHERE user_id = ? AND saldo > 0', [userId], function (err) {
      if (err) return reject(err);
      resolve(this.changes > 0);
    });
  });
}

function getUserSaldoById(userId) {
  return new Promise((resolve, reject) => {
    db.get('SELECT user_id, saldo FROM users WHERE user_id = ?', [userId], (err, row) => {
      if (err) return reject(err);
      resolve(row || null);
    });
  });
}

function getUsersWithSaldo(limit, offset) {
  return new Promise((resolve, reject) => {
    db.all('SELECT user_id, saldo FROM users WHERE saldo > 0 ORDER BY saldo DESC LIMIT ? OFFSET ?', [limit, offset], (err, rows) => {
      if (err) return reject(err);
      resolve(rows || []);
    });
  });
}

function reduceUserSaldoByInput(userId, amount) {
  return new Promise((resolve, reject) => {
    db.run('UPDATE users SET saldo = saldo - ? WHERE user_id = ? AND saldo >= ?', [amount, userId, amount], function (err) {
      if (err) return reject(err);
      resolve(this.changes > 0);
    });
  });
}

function getTotalUserWithSaldo() {
  return new Promise((resolve, reject) => {
    db.get('SELECT COUNT(*) as count FROM users WHERE saldo > 0', (err, row) => {
      if (err) return reject(err);
      resolve(row.count);
    });
  });
}

async function sendPaginatedUserSaldo(bot, ctx, page = 1, isEdit = false) {
  const perPage = 10;
  const offset = (page - 1) * perPage;

  try {
    const [users, total] = await Promise.all([
      getUsersWithSaldo(perPage, offset),
      getTotalUserWithSaldo(),
    ]);

    if (users.length === 0) return ctx.reply('📭 Tidak ada data saldo untuk ditampilkan.');

    let message = `<b>📋 Daftar Saldo User (Halaman ${page})</b>\n\n`;
    for (const user of users) {
      const username = await getUsernameById(bot, user.user_id);
      message += `🏷️ @${username}\n🆔 <code>${user.user_id}</code>\n💰 Rp.${user.saldo.toLocaleString('id-ID')}\n\n`;
    }

    const hasNext = offset + perPage < total;
    const keyboard = {
      inline_keyboard: [[
        ...(page > 1 ? [{ text: '⬅️ Prev', callback_data: `listsaldo_${page - 1}` }] : []),
        ...(hasNext ? [{ text: '➡️ Next', callback_data: `listsaldo_${page + 1}` }] : []),
      ]],
    };

    if (isEdit && ctx.callbackQuery?.message) {
      return ctx.telegram.editMessageText(ctx.chat.id, ctx.callbackQuery.message.message_id, null, message, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
      });
    }
    return ctx.reply(message, { parse_mode: 'HTML', reply_markup: keyboard });
  } catch (err) {
    logger.error('❌ Gagal mengambil daftar saldo:', err);
    return ctx.reply('❌ Terjadi kesalahan saat mengambil daftar saldo.');
  }
}

function showUnlimitedTrialPage(bot, ctx, page = 1, messageId = null) {
  const limit = 10;
  const offset = (page - 1) * limit;

  db.all('SELECT user_id FROM unlimited_trial_users ORDER BY user_id LIMIT ? OFFSET ?', [limit, offset], async (err, rows) => {
    if (err) return ctx.reply('❌ Terjadi kesalahan.');
    if (rows.length === 0) return ctx.reply('📭 Tidak ada data pengguna unlimited trial.');

    let text = `📋 *Daftar User Unlimited Trial (Halaman ${page}):*\n\n`;
    for (const [i, row] of rows.entries()) {
      const username = await getUsernameById(bot, row.user_id);
      text += `${offset + i + 1}. 👤 \`@${username}\`\n🆔 \`${row.user_id}\`\n\n`;
    }

    db.get('SELECT COUNT(*) AS total FROM unlimited_trial_users', (errCount, countRow) => {
      const total = countRow?.total || 0;
      const totalPages = Math.ceil(total / limit);
      const buttons = [];
      if (page > 1) buttons.push({ text: '⏮️ Prev', callback_data: `unlimitedtrial_prev_${page}` });
      if (page < totalPages) buttons.push({ text: 'Next ⏭️', callback_data: `unlimitedtrial_next_${page}` });

      const replyOptions = {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: buttons.length ? [buttons] : [] },
      };

      if (messageId) {
        ctx.telegram.editMessageText(ctx.chat.id, messageId, null, text, replyOptions).catch(() => {});
      } else {
        ctx.reply(text, replyOptions);
      }
    });
  });
}

async function sendPaginatedResellerList(bot, ctx, page = 1, messageId = null) {
  const limit = 10;
  const offset = (page - 1) * limit;

  try {
    const resellers = await new Promise((resolve, reject) => {
      db.all("SELECT user_id, saldo FROM users WHERE role = 'reseller' ORDER BY user_id LIMIT ? OFFSET ?", [limit, offset], (err, rows) => (err ? reject(err) : resolve(rows)));
    });

    const totalResellers = await new Promise((resolve, reject) => {
      db.get("SELECT COUNT(*) AS count FROM users WHERE role = 'reseller'", (err, row) => (err ? reject(err) : resolve(row.count)));
    });

    if (resellers.length === 0) {
      const msg = '📭 Belum ada reseller terdaftar.';
      return messageId ? ctx.telegram.editMessageText(ctx.chat.id, messageId, null, msg) : ctx.reply(msg);
    }

    let message = `👥 *Daftar Reseller (Halaman ${page}):*\n\n`;
    for (const reseller of resellers) {
      const username = await getUsernameById(bot, reseller.user_id);
      message += `👤 \`@${username}\`\n🆔 \`${reseller.user_id}\`\n💰 Saldo: Rp${(reseller.saldo || 0).toLocaleString('id-ID')}\n\n`;
    }

    const totalPages = Math.ceil(totalResellers / limit);
    const navButtons = [];
    if (page > 1) navButtons.push({ text: '⬅️ Prev', callback_data: `listreseller_prev_${page}` });
    if (page < totalPages) navButtons.push({ text: 'Next ➡️', callback_data: `listreseller_next_${page}` });

    const replyOptions = {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: navButtons.length > 0 ? [navButtons] : [] },
    };

    if (messageId) {
      try {
        await ctx.telegram.editMessageText(ctx.chat.id, messageId, null, message, replyOptions);
      } catch (e) {
        await ctx.reply(message, replyOptions);
      }
    } else {
      await ctx.reply(message, replyOptions);
    }
  } catch (err) {
    logger.error('❌ Gagal menampilkan daftar reseller:', err);
    await ctx.reply('❌ Terjadi kesalahan saat mengambil daftar reseller.');
  }
}

async function downgradeInactiveResellers(bot) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  db.all("SELECT user_id FROM users WHERE role = 'reseller'", [], (err, resellers) => {
    if (err) return logger.error('❌ Error mengambil daftar reseller untuk downgrade:', err.message);

    for (const reseller of resellers) {
      if (adminIds.includes(reseller.user_id)) continue;

      db.get(
        "SELECT COUNT(*) AS total_transactions FROM log_penjualan WHERE user_id = ? AND waktu_transaksi >= ? AND action_type IN ('create', 'renew')",
        [reseller.user_id, thirtyDaysAgo],
        (errTrx, row) => {
          if (errTrx) return;
          const totalTransactions = row?.total_transactions || 0;

          if (totalTransactions < 3) {
            db.run("UPDATE users SET role = 'member' WHERE user_id = ?", [reseller.user_id], (errUpd) => {
              if (!errUpd) {
                logger.info(`📉 Reseller ${reseller.user_id} didowngrade ke member (transaksi: ${totalTransactions})`);
                bot.telegram.sendMessage(
                  reseller.user_id,
                  '⚠️ *Pemberitahuan Penting: Role Reseller Anda telah dinonaktifkan.*\n\n' +
                  'Anda telah didowngrade menjadi *Member Biasa* karena jumlah transaksi Anda dalam 30 hari terakhir kurang dari 3 transaksi. ' +
                  'Jika Anda ingin menjadi Reseller kembali, silakan hubungi administrator.',
                  { parse_mode: 'Markdown' }
                ).catch(() => {});
              }
            });
          }
        }
      );
    }
  });
}

function registerAdminUser(bot) {
  // === SALDO COMMANDS ===
  bot.command('addsaldo', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) {
      return ctx.reply('⚠️ Anda tidak memiliki izin untuk menggunakan perintah ini.', { parse_mode: 'Markdown' });
    }
    const args = ctx.message.text.split(' ');
    if (args.length !== 3) {
      return ctx.reply('⚠️ Format salah. Gunakan: `/addsaldo <user_id> <jumlah>`', { parse_mode: 'Markdown' });
    }
    const targetUserId = parseInt(args[1], 10);
    const amount = parseInt(args[2], 10);
    if (isNaN(targetUserId) || isNaN(amount)) {
      return ctx.reply('⚠️ `user_id` dan `jumlah` harus berupa angka.', { parse_mode: 'Markdown' });
    }

    db.get('SELECT * FROM users WHERE user_id = ?', [targetUserId], (err, row) => {
      if (err) return ctx.reply('⚠️ Kesalahan saat memeriksa `user_id`.', { parse_mode: 'Markdown' });
      if (!row) return ctx.reply('⚠️ `user_id` tidak terdaftar.', { parse_mode: 'Markdown' });

      db.run('UPDATE users SET saldo = saldo + ? WHERE user_id = ?', [amount, targetUserId], async function (errUpd) {
        if (errUpd || this.changes === 0) return ctx.reply('⚠️ Gagal menambahkan saldo.', { parse_mode: 'Markdown' });
        const upgraded = await handleTopupUpgrade(bot, db, targetUserId, amount, adminIds);
        ctx.reply(`✅ Saldo sebesar \`${amount}\` berhasil ditambahkan untuk \`user_id\` \`${targetUserId}\`.` + (upgraded ? '\n🎉 User otomatis diupgrade menjadi *Reseller*!' : ''), { parse_mode: 'Markdown' });
      });
    });
  });

  bot.command('ceksaldo', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Anda tidak memiliki izin untuk menggunakan perintah ini.');
    const input = ctx.message.text.split(' ')[1];
    if (!input) return ctx.reply('⚠️ Contoh: /ceksaldo 123456789');

    const targetId = parseInt(input, 10);
    if (isNaN(targetId)) return ctx.reply('❌ Hanya mendukung ID, bukan username. Contoh: /ceksaldo 123456789');

    const user = await getUserSaldoById(targetId);
    if (!user) return ctx.reply('❌ User tidak ditemukan.');
    ctx.reply(`📋 *Saldo User:*\n🆔 \`${user.user_id}\`\n💰 Rp${user.saldo.toLocaleString('id-ID')}`, { parse_mode: 'Markdown' });
  });

  bot.command('kurangisaldo', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Anda tidak memiliki izin untuk menggunakan perintah ini.');
    const args = ctx.message.text.trim().split(' ');
    if (args.length !== 3) return ctx.reply('⚠️ Format salah. Contoh: /kurangisaldo 123456789 5000');

    const targetId = parseInt(args[1], 10);
    const amount = parseInt(args[2], 10);
    if (isNaN(targetId) || isNaN(amount) || amount <= 0) {
      return ctx.reply('❌ Format salah. Gunakan ID dan nominal angka yang valid.');
    }

    const user = await getUserSaldoById(targetId);
    if (!user) return ctx.reply('❌ User tidak ditemukan.');
    if (user.saldo < amount) return ctx.reply(`❌ Saldo user hanya Rp${user.saldo.toLocaleString('id-ID')}, tidak cukup.`);

    const success = await reduceUserSaldoByInput(targetId, amount);
    if (!success) return ctx.reply('❌ Gagal mengurangi saldo.');

    const newUser = await getUserSaldoById(targetId);
    ctx.reply(`✅ Saldo berhasil dikurangi.\n\n🆔 \`${newUser.user_id}\`\n💰 Saldo Sekarang: *Rp${newUser.saldo.toLocaleString('id-ID')}*`, { parse_mode: 'Markdown' });
  });

  bot.command('resetsaldo', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Anda tidak memiliki izin untuk menggunakan perintah ini.');
    const input = ctx.message.text.split(' ')[1];
    if (!input) return ctx.reply('⚠️ Contoh: /resetsaldo 123456789');

    const success = await resetUserSaldo(input);
    if (success) ctx.reply(`✅ Saldo untuk user *${input}* telah direset ke 0.`, { parse_mode: 'Markdown' });
    else ctx.reply('❌ Gagal reset saldo. Mungkin user tidak ditemukan atau saldonya sudah 0.');
  });

  bot.command('listsaldo', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Anda tidak memiliki izin untuk melihat daftar saldo.');
    await sendPaginatedUserSaldo(bot, ctx, 1);
  });

  // === SALDO INLINE ACTIONS ===
  async function renderUserSaldoPage(ctx, pageIndex) {
    const offset = pageIndex * 20;
    const users = await new Promise((resolve, reject) => {
      db.all(`SELECT id, user_id FROM users LIMIT 20 OFFSET ${offset}`, [], (err, rows) => (err ? reject(err) : resolve(rows)));
    });
    const totalUsers = await new Promise((resolve, reject) => {
      db.get('SELECT COUNT(*) as count FROM users', [], (err, row) => (err ? reject(err) : resolve(row.count)));
    });

    const buttons = [];
    for (let i = 0; i < users.length; i += 2) {
      const row = [];
      const u1 = await getUsernameById(bot, users[i].user_id);
      row.push({ text: u1 && u1 !== 'N/A' ? `@${u1}` : String(users[i].user_id), callback_data: `add_saldo_${users[i].user_id}` });
      if (i + 1 < users.length) {
        const u2 = await getUsernameById(bot, users[i + 1].user_id);
        row.push({ text: u2 && u2 !== 'N/A' ? `@${u2}` : String(users[i + 1].user_id), callback_data: `add_saldo_${users[i + 1].user_id}` });
      }
      buttons.push(row);
    }

    const navRow = [];
    if (pageIndex > 0) navRow.push({ text: '⬅️ Back', callback_data: `prev_users_${pageIndex - 1}` });
    if (offset + 20 < totalUsers) navRow.push({ text: '➡️ Next', callback_data: `next_users_${pageIndex + 1}` });
    if (navRow.length > 0) buttons.push(navRow);

    buttons.push([{ text: '🔙 Kembali', callback_data: 'send_main_menu' }]);
    return { inline_keyboard: buttons };
  }

  bot.action('addsaldo_user', async (ctx) => {
    await ctx.answerCbQuery();
    const replyMarkup = await renderUserSaldoPage(ctx, 0);
    await ctx.reply('📊 *Silahkan pilih user untuk menambahkan saldo:*', { reply_markup: replyMarkup, parse_mode: 'Markdown' });
  });

  bot.action(/next_users_(\d+)/, async (ctx) => {
    await ctx.answerCbQuery();
    const replyMarkup = await renderUserSaldoPage(ctx, parseInt(ctx.match[1], 10));
    await ctx.editMessageReplyMarkup(replyMarkup);
  });

  bot.action(/prev_users_(\d+)/, async (ctx) => {
    await ctx.answerCbQuery();
    const replyMarkup = await renderUserSaldoPage(ctx, parseInt(ctx.match[1], 10));
    await ctx.editMessageReplyMarkup(replyMarkup);
  });

  bot.action(/add_saldo_(\d+)/, async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) {
      return ctx.answerCbQuery('❌ Anda tidak memiliki izin.', { show_alert: true });
    }
    await ctx.answerCbQuery();
    const targetUserId = parseInt(ctx.match[1], 10);

    const userRow = await getUserSaldoById(targetUserId);
    if (!userRow) {
      return ctx.reply('⚠️ *User tidak ditemukan di database.*', { parse_mode: 'Markdown' });
    }

    const username = await getUsernameById(bot, targetUserId);
    userState[ctx.from.id] = { step: 'add_saldo', targetUserId };

    try { await ctx.deleteMessage(); } catch (e) {}

    await ctx.reply(
      `💵 *Tambah Saldo User*\n\n` +
      `👤 User: \`${username !== 'N/A' ? '@' + username : targetUserId}\`\n` +
      `🆔 ID: \`${targetUserId}\`\n` +
      `💰 Saldo Saat Ini: *Rp${(userRow.saldo || 0).toLocaleString('id-ID')}*\n\n` +
      `✍️ *Ketik jumlah saldo yang ingin ditambahkan di kolom pesan:*\n` +
      `Contoh: \`10000\``,
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_add_saldo' }]],
        },
      }
    );
  });

  bot.action('cancel_add_saldo', async (ctx) => {
    await ctx.answerCbQuery('Dibatalkan');
    delete userState[ctx.from.id];
    try { await ctx.deleteMessage(); } catch (e) {}
    await ctx.reply('❌ *Penambahan saldo dibatalkan.*', { parse_mode: 'Markdown' });
  });

  // === UNLIMITED TRIAL ===
  bot.command('unlimitedtrial', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Anda tidak memiliki izin.');
    const args = ctx.message.text.split(' ');
    if (args.length !== 2 || isNaN(args[1])) return ctx.reply('⚠️ Format salah. Gunakan: /unlimitedtrial <user_id>');

    const targetUserId = parseInt(args[1], 10);
    if (adminIds.includes(targetUserId)) return;

    db.run('INSERT OR IGNORE INTO unlimited_trial_users (user_id) VALUES (?)', [targetUserId], (err) => {
      if (err) return ctx.reply('❌ Gagal menambahkan user unlimited trial.');
      ctx.reply(`✅ User \`${targetUserId}\` sekarang bisa trial tanpa batas.`, { parse_mode: 'Markdown' });
    });
  });

  bot.command('listunlimitedtrial', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    showUnlimitedTrialPage(bot, ctx, 1);
  });

  bot.action(/^unlimitedtrial_(next|prev)_(\d+)$/, async (ctx) => {
    let page = parseInt(ctx.match[2], 10);
    page = ctx.match[1] === 'next' ? page + 1 : Math.max(1, page - 1);
    await ctx.answerCbQuery();
    showUnlimitedTrialPage(bot, ctx, page, ctx.callbackQuery.message.message_id);
  });

  bot.command('removeunlimitedtrial', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    const args = ctx.message.text.split(' ');
    if (args.length !== 2 || isNaN(args[1])) return ctx.reply('⚠️ Format salah. Gunakan: /removeunlimitedtrial <user_id>');

    const targetId = parseInt(args[1], 10);
    db.run('DELETE FROM unlimited_trial_users WHERE user_id = ?', [targetId], function (err) {
      if (err) return ctx.reply('❌ Gagal menghapus user.');
      if (this.changes === 0) return ctx.reply(`ℹ️ User \`${targetId}\` tidak ditemukan di daftar unlimited.`, { parse_mode: 'Markdown' });
      ctx.reply(`✅ Izin trial unlimited untuk user \`${targetId}\` telah dicabut.`, { parse_mode: 'Markdown' });
    });
  });

  // === RESELLER MANAGEMENT ===
  bot.command('setreseller', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('⚠️ Anda tidak memiliki izin.', { parse_mode: 'Markdown' });
    const args = ctx.message.text.split(' ');
    if (args.length !== 2 || isNaN(args[1])) return ctx.reply('⚠️ Format salah. Gunakan: `/setreseller <user_id>`', { parse_mode: 'Markdown' });

    const targetUserId = parseInt(args[1], 10);
    if (adminIds.includes(targetUserId)) return ctx.reply('⚠️ Tidak dapat mengubah role admin lain.', { parse_mode: 'Markdown' });

    db.run("UPDATE users SET role = 'reseller', reseller_since = COALESCE(NULLIF(reseller_since, 0), strftime('%s', 'now') * 1000) WHERE user_id = ?", [targetUserId], function (err) {
      if (err || this.changes === 0) return ctx.reply('⚠️ Pengguna tidak ditemukan atau sudah menjadi reseller.', { parse_mode: 'Markdown' });
      ctx.reply(`✅ Pengguna \`${targetUserId}\` berhasil diatur sebagai *Reseller*.`, { parse_mode: 'Markdown' });
      bot.telegram.sendMessage(targetUserId, '🎉 Selamat! Akun Anda telah diupgrade menjadi *Reseller*! Nikmati harga khusus dan fitur reseller.', { parse_mode: 'Markdown' }).catch(() => {});
    });
  });

  bot.command('unsetreseller', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('⚠️ Anda tidak memiliki izin.', { parse_mode: 'Markdown' });
    const args = ctx.message.text.split(' ');
    if (args.length !== 2 || isNaN(args[1])) return ctx.reply('⚠️ Format salah. Gunakan: `/unsetreseller <user_id>`', { parse_mode: 'Markdown' });

    const targetUserId = parseInt(args[1], 10);
    if (adminIds.includes(targetUserId)) return ctx.reply('⚠️ Tidak dapat mengubah role admin lain.', { parse_mode: 'Markdown' });

    db.run("UPDATE users SET role = 'member' WHERE user_id = ?", [targetUserId], function (err) {
      if (err || this.changes === 0) return ctx.reply('⚠️ Pengguna tidak ditemukan atau sudah menjadi member.', { parse_mode: 'Markdown' });
      ctx.reply(`✅ Pengguna \`${targetUserId}\` berhasil diubah menjadi *Member Biasa*.`, { parse_mode: 'Markdown' });
      bot.telegram.sendMessage(targetUserId, '😔 Informasi: Role akun Anda telah diubah menjadi *Member Biasa*.', { parse_mode: 'Markdown' }).catch(() => {});
    });
  });

  bot.command('listreseller', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Anda tidak memiliki izin.', { parse_mode: 'Markdown' });
    await sendPaginatedResellerList(bot, ctx, 1);
  });

  bot.action('listreseller', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) {
      return ctx.answerCbQuery('❌ Anda tidak memiliki izin.', { show_alert: true });
    }
    await ctx.answerCbQuery();
    await sendPaginatedResellerList(bot, ctx, 1);
  });

  bot.action(/^listreseller_(next|prev)_(\d+)$/, async (ctx) => {
    let page = parseInt(ctx.match[2], 10);
    page = ctx.match[1] === 'next' ? page + 1 : Math.max(1, page - 1);
    await ctx.answerCbQuery();
    await sendPaginatedResellerList(bot, ctx, page, ctx.callbackQuery.message.message_id);
  });

  bot.command('setdiskonreseller', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('⚠️ Anda tidak memiliki izin.', { parse_mode: 'Markdown' });
    const args = ctx.message.text.split(' ');
    const discountPercent = parseInt(args[1], 10);
    if (args.length !== 2 || isNaN(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      return ctx.reply('⚠️ Format salah. Gunakan: `/setdiskonreseller <persen>` (0-100)', { parse_mode: 'Markdown' });
    }
    db.run('UPDATE reseller_config SET discount_percent = ? WHERE id = 1', [discountPercent], (err) => {
      if (err) return ctx.reply('❌ Kesalahan saat mengatur diskon reseller.', { parse_mode: 'Markdown' });
      ctx.reply(`✅ Diskon reseller berhasil diatur menjadi *${discountPercent}%*.`, { parse_mode: 'Markdown' });
    });
  });

  bot.command('resetdiskonreseller', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('⚠️ Anda tidak memiliki izin.', { parse_mode: 'Markdown' });
    db.run('UPDATE reseller_config SET discount_percent = 0 WHERE id = 1', (err) => {
      if (err) return ctx.reply('❌ Kesalahan saat mereset diskon reseller.', { parse_mode: 'Markdown' });
      ctx.reply('✅ Diskon reseller berhasil direset menjadi *0%*.', { parse_mode: 'Markdown' });
    });
  });

  // === TEXT INPUT ADD SALDO ===
  bot.on('text', async (ctx, next) => {
    const userId = ctx.from.id;
    const teks = ctx.message?.text?.trim();
    const state = userState[userId];

    if (!teks || teks.startsWith('/') || !state || state.step !== 'add_saldo') return next();

    if (!adminIds.includes(userId)) {
      delete userState[userId];
      return next();
    }

    const cleanNum = teks.replace(/[.,\s]/g, '');
    if (!/^\d+$/.test(cleanNum)) {
      return ctx.reply('⚠️ *Jumlah saldo tidak valid. Masukkan angka saja (contoh: `10000`).*', { parse_mode: 'Markdown' });
    }

    const amount = parseInt(cleanNum, 10);
    if (isNaN(amount) || amount <= 0) {
      return ctx.reply('⚠️ *Jumlah saldo harus lebih dari 0.*', { parse_mode: 'Markdown' });
    }

    const targetUserId = state.targetUserId;
    delete userState[userId];

    db.run('UPDATE users SET saldo = saldo + ? WHERE user_id = ?', [amount, targetUserId], async function (err) {
      if (err) {
        logger.error('❌ Error tambah saldo:', err.message);
        return ctx.reply('❌ *Terjadi kesalahan saat menambahkan saldo user.*', { parse_mode: 'Markdown' });
      }
      if (this.changes === 0) {
        return ctx.reply('⚠️ *Pengguna tidak ditemukan atau saldo tidak berubah.*', { parse_mode: 'Markdown' });
      }

      const updated = await getUserSaldoById(targetUserId);
      const saldoAkhir = updated ? updated.saldo : amount;

      await ctx.reply(
        `✅ *Saldo Berhasil Ditambahkan*\n\n` +
        `🆔 User ID: \`${targetUserId}\`\n` +
        `➕ Ditambahkan: *Rp${amount.toLocaleString('id-ID')}*\n` +
        `💰 Saldo Sekarang: *Rp${saldoAkhir.toLocaleString('id-ID')}*`,
        { parse_mode: 'Markdown' }
      );
        await handleTopupUpgrade(bot, db, targetUserId, amount, adminIds);
    });
  });

  bot.command('setminupreseller', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Khusus admin.');
    const parts = ctx.message.text.trim().split(/\s+/);
    const val = Number(parts[1]);
    if (parts.length < 2 || Number.isNaN(val) || val < 0) {
      return ctx.reply('⚠️ Format: /setminupreseller <nominal_rupiah> (0 = nonaktif)');
    }
    const cfg = await updateResellerCycleConfig(db, { min_topup_reseller: Math.floor(val) });
    return ctx.reply(`✅ Minimal top-up auto-upgrade reseller diatur ke *Rp${cfg.min_topup_reseller.toLocaleString('id-ID')}*.`, { parse_mode: 'Markdown' });
  });

  bot.command('settargetreseller', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Khusus admin.');
    const parts = ctx.message.text.trim().split(/\s+/);
    const trx = Number(parts[1]);
    const spend = parts[2] !== undefined ? Number(parts[2]) : undefined;
    if (parts.length < 2 || Number.isNaN(trx) || trx < 0 || (spend !== undefined && (Number.isNaN(spend) || spend < 0))) {
      return ctx.reply('⚠️ Format: /settargetreseller <min_transaksi_30hari> [min_nominal_30hari]');
    }
    const patch = { monthly_target_trx: Math.floor(trx) };
    if (spend !== undefined) patch.monthly_target_spend = Math.floor(spend);
    const cfg = await updateResellerCycleConfig(db, patch);
    return ctx.reply(
      `✅ Target 30 hari reseller: *${cfg.monthly_target_trx} transaksi* & belanja minimal *Rp${cfg.monthly_target_spend.toLocaleString('id-ID')}*.`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.command('inforeseller', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('❌ Khusus admin.');
    const cfg = await getResellerCycleConfig(db);
    return ctx.reply(
      `🏆 *KONFIGURASI RESELLER*\n` +
      `• Diskon: *${cfg.discount_percent}%*\n` +
      `• Min Top-Up Upgrade/Re-Upgrade: *Rp${cfg.min_topup_reseller.toLocaleString('id-ID')}*\n` +
      `• Target 30 Hari: *${cfg.monthly_target_trx} transaksi* | Belanja *Rp${cfg.monthly_target_spend.toLocaleString('id-ID')}*`,
      { parse_mode: 'Markdown' }
    );
  });
}

module.exports = {
  registerAdminUser,
  sendPaginatedUserSaldo,
  sendPaginatedResellerList,
  showUnlimitedTrialPage,
  downgradeInactiveResellers,
};
