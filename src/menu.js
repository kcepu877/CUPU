const os = require('os');
const {
  db,
  logger,
  NAMA_STORE,
  adminIds,
  primaryAdminId,
  lastMenus,
  userState,
} = require('./config');

const REQUIRED_CHANNEL = '@dstore8';
const REQUIRED_GROUP = '@ZstoreVpn';
const channelLink = 'https://t.me/dstore8';
const groupLink = 'https://t.me/ZstoreVpn';

async function sendJoinGate(ctx) {
  const gateText =
`🔔 *Selamat Datang Di ${NAMA_STORE} 🤗*

\`\`\`
Untuk menggunakan bot ini, Anda harus bergabung
dengan komunitas kami terlebih dahulu.
\`\`\`

📢 *Channel*: ${REQUIRED_CHANNEL}
👥 *Group*  : ${REQUIRED_GROUP}

Silakan gabung ke keduanya, lalu tekan tombol
"✅ Saya Sudah Bergabung" di bawah ini untuk lanjut.`;

  try {
    await ctx.reply(gateText, {
      parse_mode: 'Markdown',
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔗 Gabung Channel kami', url: channelLink }],
          [{ text: '💬 Gabung Group kami', url: groupLink }],
          [{ text: '✅ Saya Sudah Bergabung, Lanjutkan', callback_data: 'continue_after_join' }],
        ],
      },
    });
  } catch (e) {
    logger.error('Gagal mengirim Join Gate:', e.message);
  }
}

async function checkMembership(ctx) {
  const userId = ctx.from?.id;
  if (!userId) return true;

  try {
    const ch = await ctx.telegram.getChatMember(REQUIRED_CHANNEL, userId);
    const gr = await ctx.telegram.getChatMember(REQUIRED_GROUP, userId);
    const okStatus = new Set(['creator', 'administrator', 'member', 'owner']);
    if (okStatus.has(ch?.status) && okStatus.has(gr?.status)) {
      return true;
    }
  } catch (e) {
    logger.warn('checkMembership warn:', e.message);
  }
  return true;
}

async function sendNewMenu(ctx, text, keyboard, userId) {
  try {
    const sentMessage = await ctx.reply(text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: keyboard },
    });
    lastMenus[userId] = sentMessage.message_id;
    logger.info(`✅ Menu utama baru dikirim untuk user ${userId}`);
    return sentMessage;
  } catch (e) {
    logger.error(`❌ Gagal kirim menu baru untuk user ${userId}:`, e.message);
    return null;
  }
}

async function sendMainMenu(ctx, bot) {
  const userId = ctx.from.id;
  const chatId = ctx.chat.id;

  try {
    if (lastMenus[userId]) {
      try {
        await ctx.telegram.deleteMessage(chatId, lastMenus[userId]);
        logger.info(`🧹 Menu lama user ${userId} dihapus`);
      } catch (e) {
        if (!e.message.includes('message to delete not found')) {
          console.warn(`⚠️ Gagal hapus menu lama user ${userId}:`, e.message);
        }
      }
      delete lastMenus[userId];
    }

    delete userState[chatId];
    delete userState[userId];
    if (global.depositState && global.depositState[userId]) {
      delete global.depositState[userId];
    }

    const userName = ctx.from.username ? `@${ctx.from.username}` : (ctx.from.first_name || 'Member');
    let saldo = 0;
    let userRole = 'member';

    try {
      const row = await new Promise((resolve, reject) => {
        db.get('SELECT saldo, role FROM users WHERE user_id = ?', [userId], (err, row) => {
          if (err) reject(err);
          else resolve(row);
        });
      });
      saldo = row ? row.saldo : 0;
      userRole = row ? row.role : 'member';
    } catch (e) {
      logger.error('Error fetching user data:', e.message);
    }

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()).toISOString();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

    let userToday = 0, userWeek = 0, userMonth = 0;
    let globalToday = 0, globalWeek = 0, globalMonth = 0;

    try {
      [userToday, userWeek, userMonth] = await Promise.all([
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) as count FROM log_penjualan WHERE user_id = ? AND waktu_transaksi >= ? AND action_type IN ("create","renew")',
            [userId, todayStart], (err, row) => resolve(row ? row.count : 0));
        }),
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) as count FROM log_penjualan WHERE user_id = ? AND waktu_transaksi >= ? AND action_type IN ("create","renew")',
            [userId, weekStart], (err, row) => resolve(row ? row.count : 0));
        }),
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) as count FROM log_penjualan WHERE user_id = ? AND waktu_transaksi >= ? AND action_type IN ("create","renew")',
            [userId, monthStart], (err, row) => resolve(row ? row.count : 0));
        }),
      ]);

      [globalToday, globalWeek, globalMonth] = await Promise.all([
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) as count FROM log_penjualan WHERE waktu_transaksi >= ? AND action_type IN ("create","renew")',
            [todayStart], (err, row) => resolve(row ? row.count : 0));
        }),
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) as count FROM log_penjualan WHERE waktu_transaksi >= ? AND action_type IN ("create","renew")',
            [weekStart], (err, row) => resolve(row ? row.count : 0));
        }),
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) as count FROM log_penjualan WHERE waktu_transaksi >= ? AND action_type IN ("create","renew")',
            [monthStart], (err, row) => resolve(row ? row.count : 0));
        }),
      ]);
    } catch (e) {
      logger.error('Error fetching statistics:', e.message);
    }

    let jumlahPengguna = 0;
    let jumlahServer = 0;
    try {
      const [userCount, serverCount] = await Promise.all([
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) AS count FROM users', (err, row) => resolve(err ? 0 : row.count));
        }),
        new Promise((resolve) => {
          db.get('SELECT COUNT(*) AS count FROM Server', (err, row) => resolve(err ? 0 : row.count));
        }),
      ]);
      jumlahPengguna = userCount;
      jumlahServer = serverCount;
    } catch (e) {
      logger.error('Gagal ambil data jumlah user/server:', e.message);
    }

    const [tombolTrialAktif, tombolSewaScriptAktif, isUnlimited] = await Promise.all([
      new Promise((resolve) => {
        db.get('SELECT show_trial_button FROM ui_config WHERE id = 1', (err, row) => resolve(err ? false : row?.show_trial_button === 1));
      }),
      new Promise((resolve) => {
        db.get('SELECT show_sewa_script_button FROM ui_config WHERE id = 1', (err, row) => resolve(err ? false : row?.show_sewa_script_button === 1));
      }),
      new Promise((resolve) => {
        db.get('SELECT * FROM unlimited_trial_users WHERE user_id = ?', [userId], (err, row) => resolve(err ? false : row != null));
      }),
    ]);

    const isAdmin = adminIds.includes(userId);
    const bolehLihatTrial = tombolTrialAktif || isUnlimited || isAdmin;

    let adminUsername = 'Admin';
    try {
      const telegramClient = bot ? bot.telegram : ctx.telegram;
      const adminChat = await telegramClient.getChat(primaryAdminId);
      if (adminChat.username) adminUsername = adminChat.username;
    } catch (e) {
      logger.warn('⚠️ Gagal mengambil username admin:', e.message);
    }

    const uptime = os.uptime();
    const days = Math.floor(uptime / 86400);
    const hours = Math.floor((uptime % 86400) / 3600);
    const minutes = Math.floor((uptime % 3600) / 60);
    const seconds = Math.floor(uptime % 60);
    const uptimeFormatted = `${days}d ${hours}h ${minutes}m ${seconds}s`;

    const dayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const currentDay = dayNames[now.getDay()];
    const currentDate = new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(now);
    const timeNow = now.toTimeString().split(' ')[0];

    let statusText = `👤 <b>ꜱᴛᴀᴛᴜꜱ:</b> <code>Member</code>`;
    if (isAdmin) statusText = `👑 <b>ꜱᴛᴀᴛᴜꜱ:</b> <code>Admin</code>`;
    else if (userRole === 'reseller') statusText = `🏆 <b>ꜱᴛᴀᴛᴜꜱ:</b> <code>Reseller</code>`;

    const todayStr = new Date().toISOString().split('T')[0];
    const trialInfoText = await new Promise((resolve) => {
      db.get('SELECT * FROM unlimited_trial_users WHERE user_id = ?', [userId], (eUnlim, rUnlim) => {
        if (isAdmin || rUnlim) {
          return resolve('✨ ᴛʀɪᴀʟ ᴜɴʟɪᴍɪᴛᴇᴅ');
        }
        db.get('SELECT trial_limit_member, trial_limit_reseller FROM ui_config WHERE id = 1', (eCfg, rCfg) => {
          const limMember = rCfg?.trial_limit_member != null ? Number(rCfg.trial_limit_member) : 3;
          const limReseller = rCfg?.trial_limit_reseller != null ? Number(rCfg.trial_limit_reseller) : 10;
          const maxTrial = userRole === 'reseller' ? limReseller : limMember;
          db.get('SELECT count FROM TrialLog WHERE user_id = ? AND date = ?', [userId, todayStr], (eLog, rLog) => {
            const used = Number(rLog?.count || 0);
            const sisa = Math.max(0, maxTrial - used);
            resolve(`✨ ᴛʀɪᴀʟ ${sisa}/${maxTrial}x ꜱᴇʜᴀʀɪ`);
          });
        });
      });
    });

    const statusClean = isAdmin ? '👑 Admin' : userRole === 'reseller' ? '🏆 Reseller VIP' : '👤 Member';
    const safeStore = String(NAMA_STORE || 'VPN STORE').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const messageText =
      `💠 <b>${safeStore} — DASHBOARD LAYANAN</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<blockquote>Selamat datang di layanan VPN otomatis <b>${safeStore}</b>. Aktivasi instan 24/7, multi-protokol, dan manajemen akun mandiri.</blockquote>\n\n` +
      `👤 <b>PROFIL AKUN</b>\n` +
      `• <b>Pengguna:</b> ${userName} (<code>${userId}</code>)\n` +
      `• <b>Status:</b> <code>${statusClean}</code>\n` +
      `• <b>Saldo Aktif:</b> <code>Rp${saldo.toLocaleString('id-ID')}</code>\n` +
      `• <b>Kuota Trial:</b> ${trialInfoText}\n\n` +
      `📊 <b>RINGKASAN TRANSAKSI</b>\n` +
      `• <b>Akun Anda:</b> Hari ini <b>${userToday}</b> | Minggu <b>${userWeek}</b> | Bulan <b>${userMonth}</b>\n` +
      `• <b>Total Global:</b> Hari ini <b>${globalToday}</b> | Minggu <b>${globalWeek}</b> | Bulan <b>${globalMonth}</b>\n\n` +
      `🌐 <b>STATUS SISTEM & SERVER</b>\n` +
      `• <b>Infrastruktur:</b> <code>${jumlahServer} Server Aktif</code> • <code>${jumlahPengguna} Member</code>\n` +
      `• <b>Waktu Server:</b> <code>${timeNow} WIB</code> (${currentDay}, ${currentDate})\n` +
      `• <b>Uptime Sistem:</b> <code>${uptimeFormatted}</code>\n` +
      `• <b>Layanan Bantuan:</b> <a href="https://t.me/${adminUsername}">@${adminUsername}</a>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━`;
    const keyboard = [];
    if (bolehLihatTrial) keyboard.push([{ text: '💠 Trial Akun', callback_data: 'service_trial' }]);
    keyboard.push([
      { text: '✏️ Buat Akun', callback_data: 'service_create' },
      { text: '♻️ Renew Akun', callback_data: 'service_renew' },
    ]);
    keyboard.push([
      { text: '📋 Akun Saya & Config', callback_data: 'menu_my_accounts' },
      { text: '🔄 Ganti Protokol', callback_data: 'service_switch_proto' },
    ]);
    if (tombolSewaScriptAktif) keyboard.push([{ text: '🛒 Sewa Script', callback_data: 'service_sewascript' }]);
    keyboard.push([{ text: '💰 TopUp Saldo', callback_data: 'menu_topup' }]);

    let sentMessage = null;
    if (ctx.updateType === 'callback_query' && ctx.callbackQuery?.message) {
      try {
        sentMessage = await ctx.editMessageText(messageText, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: keyboard },
        });
        logger.info(`✅ Menu utama diedit untuk user ${userId}`);
      } catch (error) {
        sentMessage = await sendNewMenu(ctx, messageText, keyboard, userId);
      }
    } else {
      sentMessage = await sendNewMenu(ctx, messageText, keyboard, userId);
    }

    if (sentMessage?.message_id) {
      lastMenus[userId] = sentMessage.message_id;
      return sentMessage;
    }

    const resent = await sendNewMenu(ctx, messageText, keyboard, userId);
    if (resent?.message_id) lastMenus[userId] = resent.message_id;
    return resent;
  } catch (error) {
    logger.error(`❌ Error fatal di sendMainMenu untuk user ${userId}:`, error.message);
    return ctx.reply('⚠️ Gagal menampilkan menu utama, coba /menu.').catch(() => null);
  }
}

function registerMenu(bot) {
  bot.action('continue_after_join', async (ctx) => {
    try { await ctx.answerCbQuery(); } catch (e) {}
    if (await checkMembership(ctx)) {
      return sendMainMenu(ctx, bot);
    }
    return sendJoinGate(ctx);
  });

  async function ensureUserRegistered(ctx) {
    const userId = ctx.from.id;
    await new Promise((resolve) => {
      db.get('SELECT * FROM users WHERE user_id = ?', [userId], (err, row) => {
        if (err) {
          logger.error('❌ Kesalahan saat memeriksa user_id:', err.message);
          return resolve();
        }
        if (!row) {
          db.run("INSERT INTO users (user_id, role, joined_at, last_active) VALUES (?, ?, strftime('%s','now'), strftime('%s','now'))", [userId, 'member'], (errIns) => {
            if (errIns) logger.error('❌ Gagal menyimpan user_id:', errIns.message);
            else logger.info(`✅ User ID ${userId} berhasil disimpan`);
            resolve();
          });
        } else {
          resolve();
        }
      });
    });
  }

  bot.command('start', async (ctx) => {
    logger.info('📥 Perintah /start diterima');
    const userId = ctx.from.id;
    const chatId = ctx.chat.id;
    try { await ctx.telegram.deleteMessage(chatId, ctx.message.message_id); } catch (e) {}
    const joined = await checkMembership(ctx);
    if (!joined) {
      return sendJoinGate(ctx);
    }
    await ensureUserRegistered(ctx);

    const stats = await new Promise((resolve) => {
      db.get(
        `SELECT
          COUNT(*) AS totalUsers,
          SUM(CASE WHEN LOWER(COALESCE(role, 'member')) = 'reseller' THEN 1 ELSE 0 END) AS totalResellers
         FROM users`,
        (err, uRow) => {
          const totalUsers = Number(uRow?.totalUsers || 0);
          const totalResellers = Number(uRow?.totalResellers || 0);
          db.all(
            'SELECT id, nama_server, total_create_akun, batas_create_akun, harga, harga_mingguan, harga_bulanan FROM Server ORDER BY id ASC',
            (errSrv, servers) => {
              const list = Array.isArray(servers) ? servers : [];
              resolve({ totalUsers, totalResellers, servers: list });
            }
          );
        }
      );
    });

    const esc = (v = '') =>
      String(v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const totalServers = stats.servers.length;
    const serverLines =
      totalServers === 0
        ? '• <i>Belum ada server terdaftar</i>'
        : stats.servers
            .map((srv, idx) => {
              const nama = esc(srv.nama_server || `Server #${idx + 1}`);
              const used = Number(srv.total_create_akun || 0);
              const limit = Number(srv.batas_create_akun || 0);
              const capText = limit > 0 ? `${used}/${limit}` : `${used}`;
              const fullTag = limit > 0 && used >= limit ? ' <b>[FULL]</b>' : '';
              return `• <b>${nama}</b> — <code>${capText}</code>${fullTag} • <code>ON</code>`;
            })
            .join('\n');

    let minPrice = null;
    for (const srv of stats.servers) {
      for (const pVal of [srv.harga, srv.harga_mingguan, srv.harga_bulanan]) {
        const n = Number(pVal);
        if (Number.isFinite(n) && n > 0 && (minPrice === null || n < minPrice)) {
          minPrice = n;
        }
      }
    }
    const startPriceText =
      minPrice !== null ? `Rp${minPrice.toLocaleString('id-ID')}` : 'Belum diatur';

    const startText =
      `💠 <b>SELAMAT DATANG DI ${esc(NAMA_STORE)}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<blockquote>Penyedia layanan tunneling & VPN premium otomatis 24 jam dengan dukungan SSH, VMess, VLESS, Trojan, dan NoobzVPN.</blockquote>\n\n` +
      `📊 <b>STATISTIK PLATFORM</b>\n` +
      `• <b>Total Pengguna:</b> <code>${stats.totalUsers.toLocaleString('id-ID')} Member</code> (<code>${stats.totalResellers.toLocaleString('id-ID')} Reseller</code>)\n` +
      `• <b>Node Tersedia:</b> <code>${totalServers} Server Aktif</code>\n` +
      `• <b>Tarif Mulai:</b> <code>${startPriceText}</code>\n\n` +
      `🌐 <b>DAFTAR SERVER TERSEDIA</b>\n${serverLines}\n\n` +
      `⚡ <i>Semua server dipantau otomatis dan siap digunakan kapan saja. Silakan pilih menu di bawah ini:</i>`;

    const currentRole = await new Promise((resolve) => {
      db.get('SELECT role FROM users WHERE user_id = ?', [userId], (err, row) => {
        resolve(row && row.role ? String(row.role).toLowerCase() : 'member');
      });
    });
    const startKeyboard = [
      [
        { text: '📋 Menu', callback_data: 'send_main_menu' },
        { text: '💰 Topup', callback_data: 'menu_topup' },
      ],
    ];
    if (currentRole !== 'reseller') {
      startKeyboard.push([
        { text: '🏆 Gabung Reseller', callback_data: 'gabung_reseller' },
      ]);
    }
    const sent = await ctx.reply(startText, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: startKeyboard,
      },
    });
    if (sent?.message_id) {
      lastMenus[userId] = sent.message_id;
    }
  });

  bot.command('menu', async (ctx) => {
    logger.info('📥 Perintah /menu diterima');
    const chatId = ctx.chat.id;
    try { await ctx.telegram.deleteMessage(chatId, ctx.message.message_id); } catch (e) {}
    const joined = await checkMembership(ctx);
    if (!joined) {
      return sendJoinGate(ctx);
    }
    await ensureUserRegistered(ctx);
    await sendMainMenu(ctx, bot);
  });

  bot.action('gabung_reseller', async (ctx) => {
    try {
      await ctx.answerCbQuery();
      const resellerInfo =
        `🏆 <b>SYARAT &amp; KETENTUAN GABUNG RESELLER</b>\n\n` +
        `1️⃣ <b>Topup Awal Minimal Rp 50.000</b> (dapat disesuaikan oleh admin).\n` +
        `2️⃣ <b>Bebas Topup (Auto Reseller):</b> Mencapai target <b>10x transaksi</b> dengan durasi/akun <b>1 bulan</b> (10 VPN aktif 1 bulan) dalam 1 bulan otomatis menjadi <b>Reseller</b>.\n` +
        `3️⃣ <b>Pertahankan Status Reseller:</b> Opsi 1 &amp; 2 wajib mempertahankan minimal <b>5x transaksi durasi bulanan</b> tiap bulan—jika kurang dari itu, otomatis turun ke <b>Member</b> biasa.\n\n` +
        `Silakan pilih nominal Topup di bawah ini:`;

      await ctx.reply(resellerInfo, { parse_mode: 'HTML' });

      ctx.update.callback_query.data = 'menu_topup';
      return bot.handleUpdate(ctx.update);
    } catch (err) {
      logger.error('❌ Gagal memproses tombol gabung_reseller:', err.message);
      return ctx.reply('⚠️ Terjadi kesalahan saat membuka info reseller. Silakan coba menu Topup.');
    }
  });

  bot.action('send_main_menu', async (ctx) => {
    const userId = ctx.from.id;
    const chatId = ctx.chat.id;

    try {
      await ctx.answerCbQuery();
      if (lastMenus[userId]) {
        try {
          await ctx.telegram.deleteMessage(chatId, lastMenus[userId]);
        } catch (e) {}
      }
      const sent = await sendMainMenu(ctx, bot);
      if (sent?.message_id) {
        lastMenus[userId] = sent.message_id;
      } else {
        await ctx.reply('⚠️ Gagal menampilkan menu utama, coba /menu.');
      }
    } catch (error) {
      logger.error(`❌ Gagal handle tombol send_main_menu untuk user ${userId}:`, error.message);
      await ctx.reply('❌ Terjadi kesalahan saat memuat menu utama.\nSilakan ketik /menu untuk kembali.');
    }
  });

  bot.action('cek_saldo', async (ctx) => {
    try {
      const userId = ctx.from.id;
      const row = await new Promise((resolve, reject) => {
        db.get('SELECT saldo FROM users WHERE user_id = ?', [userId], (err, row) => {
          if (err) return reject(new Error('❌ *Terjadi kesalahan saat memeriksa saldo Anda. Silahkan coba lagi nanti.*'));
          resolve(row);
        });
      });

      if (row) {
        await ctx.reply(`📊 *Cek Saldo*\n\n🆔 ID Telegram: ${userId}\n💰 Sisa Saldo: Rp${row.saldo}`, {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [
              [{ text: '💸 Top Up', callback_data: 'menu_topup' }, { text: '📝 Menu Utama', callback_data: 'send_main_menu' }],
            ],
          },
        });
      } else {
        await ctx.reply('⚠️ *Anda belum memiliki saldo. Silahkan tambahkan saldo terlebih dahulu.*', { parse_mode: 'Markdown' });
      }
    } catch (error) {
      logger.error('❌ Kesalahan saat memeriksa saldo:', error);
      await ctx.reply(`❌ *${error.message}*`, { parse_mode: 'Markdown' });
    }
  });
}

module.exports = {
  registerMenu,
  sendMainMenu,
};
