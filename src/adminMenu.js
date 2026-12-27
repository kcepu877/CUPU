const fs = require('fs');
const {
  db,
  logger,
  adminIds,
  ADMIN_WA,
  loadButtonConfig,
  saveButtonConfig,
  lastMenus,
  userState,
} = require('./config');
const { formatRupiah } = require('./utils');
const { registerAdminAccounts, setAutoKickConfig, renderAdminUserList } = require('../modules/adminAccounts');

async function sendAdminMenu(ctx) {
  const config = loadButtonConfig();
  const userId = ctx.from.id;
  const chatId = ctx.chat.id;

  const showTrial = await new Promise((resolve) => {
    db.get('SELECT show_trial_button FROM ui_config WHERE id = 1', (err, row) => {
      if (err || !row) return resolve(1);
      resolve(row.show_trial_button === 1 ? 1 : 0);
    });
  });

  const showSewaScript = await new Promise((resolve) => {
    db.get('SELECT show_sewa_script_button FROM ui_config WHERE id = 1', (err, row) => {
      if (err || !row) return resolve(1);
      resolve(row.show_sewa_script_button === 1 ? 1 : 0);
    });
  });

  const showGopay = await new Promise((resolve) => {
    db.get('SELECT show_gopay_button FROM ui_config WHERE id = 1', (err, row) => {
      if (err || !row || row.show_gopay_button == null) return resolve(1);
      resolve(Number(row.show_gopay_button) === 1 ? 1 : 0);
    });
  });
  const trialSettings = await new Promise((resolve) => {
    db.get('SELECT trial_min_saldo, trial_limit_member, trial_limit_reseller FROM ui_config WHERE id = 1', (err, row) => {
      if (err || !row) return resolve({ minSaldo: 0, limitMember: 2, limitReseller: 5 });
      resolve({
        minSaldo: Number(row.trial_min_saldo || 0),
        limitMember: row.trial_limit_member != null ? Number(row.trial_limit_member) : 2,
        limitReseller: row.trial_limit_reseller != null ? Number(row.trial_limit_reseller) : 5,
      });
    });
  });
  const adminKeyboard = [
    [{ text: '✏️ Tambah Server', callback_data: 'addserver' }, { text: '❌ Hapus Server', callback_data: 'deleteserver' }],
    [{ text: '💲 Edit Harga', callback_data: 'editserver_harga' }, { text: '📝 Edit Nama', callback_data: 'nama_server_edit' }],
    [{ text: '🌐 Edit Domain', callback_data: 'editserver_domain' }, { text: '🔑 Edit Auth', callback_data: 'editserver_auth' }],
    [{ text: '📊 Edit Quota', callback_data: 'editserver_quota' }, { text: '📶 Edit Limit IP', callback_data: 'editserver_limit_ip' }],
    [{ text: '🔢 Edit Batas Create', callback_data: 'editserver_batas_create_akun' }, { text: '🔢 Edit Total Create', callback_data: 'editserver_total_create_akun' }],
    [{ text: '💵 Tambah Saldo', callback_data: 'addsaldo_user' }, { text: '📋 List Server', callback_data: 'listserver' }],
    [{ text: '👥 Cek User', callback_data: 'adm_users_1_all' }],
    [{ text: '♻️ Reset Server', callback_data: 'resetdb' }, { text: 'ℹ️ Detail Server', callback_data: 'detailserver' }],
    [{ text: '🎁 Set Bonus TopUp', callback_data: 'bonus_topup_setting' }, { text: '📜 Log Bonus TopUp', callback_data: 'log_bonus_topup' }],
    [{ text: `${config.topup_saldo !== false ? "✅" : "❌"} Topup QRIS DANA`, callback_data: "toggle_topup_saldo" }],
    [{ text: `${showTrial ? '✅' : '❌'} Tombol Trial`, callback_data: `toggle_trial_btn_${showTrial ? 'off' : 'on'}` }, { text: `${showSewaScript ? '✅' : '❌'} Tombol Sewa Script`, callback_data: `toggle_sewascript_btn_${showSewaScript ? 'off' : 'on'}` }],
    [{ text: '\uD83D\uDCB0 Min Saldo Trial', callback_data: 'set_trial_min_saldo' }, { text: '\uD83C\uDFAF Batas Trial Harian', callback_data: 'set_trial_limit_role' }],
    [{ text: `${showGopay ? '\uD83D\uDFE2 GoPay: AKTIF' : '\uD83D\uDD34 GoPay: NONAKTIF'}`, callback_data: `toggle_gopay_btn_${showGopay ? 0 : 1}` }],
    [{ text: '📈 Hasil Penjualan', callback_data: 'statistik_penjualan' }, { text: '📑 Log Topup', callback_data: 'log_topup' }],
    [{ text: '👥 List Reseller', callback_data: 'listreseller' }],
    [{ text: '🔙 Kembali', callback_data: 'send_main_menu' }],
  ];

  const messageText = `
╔════════════════════════╗
║           🏷️ *≡ MENU ADMIN VPN ≡* 🏷️                        ║
╚════════════════════════╝
💸 *» PILIH MENU ADMIN DIBAWAH INI:*  
━━━━━━━━━━━━━━━━━━━━━━━━━━
✏️ TAMBAH SERVER        ❌ HAPUS SERVER
💲 EDIT HARGA               📝 EDIT NAMA
🌐 EDIT DOMAIN             🔑 EDIT AUTH
📊 EDIT QUOTA               📶 EDIT LIMIT IP
🔢 BATAS CREATE           🔢 TOTAL CREATE
💵 TAMBAH SALDO         📋 LIST SERVER
♻️ RESET SERVER           ℹ️ DETAIL SERVER
🎁 BONUS TOPUP           📜 LOG BONUS TOPUP
${config.topup_saldo ? '✅' : '❌'} TOPUP QRIS DANA
${showTrial ? '✅' : '❌'} TOMBOL TRIAL          ${showSewaScript ? '✅' : '❌'} TOMBOL SEWA SCRIPT
\uD83D\uDFE2 QRIS GOPAY: ${showGopay ? 'AKTIF' : 'NONAKTIF'}
\uD83D\uDCB0 MIN SALDO TRIAL: Rp${trialSettings.minSaldo.toLocaleString('id-ID')}
\uD83C\uDFAF LIMIT TRIAL: Member ${trialSettings.limitMember}/hr | Reseller ${trialSettings.limitReseller}/hr
📈 HASIL PENJUALAN     📑 LOG TOPUP
👥 LIST RESELLER        
━━━━━━━━━━━━━━━━━━━━━━━━━━
🔙 KEMBALI
━━━━━━━━━━━━━━━━━━━━━━━━━━
`;

  if (lastMenus[userId]) {
    try { await ctx.telegram.deleteMessage(chatId, lastMenus[userId]); } catch (e) {}
    delete lastMenus[userId];
  }

  if (ctx.updateType === 'callback_query') {
    try {
      const sent = await ctx.editMessageText(messageText, {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: adminKeyboard },
      });
      if (sent?.message_id) lastMenus[userId] = sent.message_id;
      return sent;
    } catch (error) {}
  }

  const sent = await ctx.reply(messageText, {
    parse_mode: 'Markdown',
    reply_markup: { inline_keyboard: adminKeyboard },
  });
  if (sent?.message_id) lastMenus[userId] = sent.message_id;
  return sent;
}

function registerAdminMenu(bot) {
  bot.command('admin', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) {
      try { await ctx.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id); } catch (e) {}
      return ctx.reply('❌ Anda tidak memiliki izin untuk mengakses menu admin.');
    }

    try { await ctx.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id); } catch (e) {}
    if (lastMenus[ctx.from.id]) {
      try { await ctx.telegram.deleteMessage(ctx.chat.id, lastMenus[ctx.from.id]); } catch (e) {}
      delete lastMenus[ctx.from.id];
    }

    const sent = await sendAdminMenu(ctx);
    if (sent?.message_id) lastMenus[ctx.from.id] = sent.message_id;
  });

  bot.command('hapuslog', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return ctx.reply('Tidak ada izin!');
    try {
      if (fs.existsSync('bot-combined.log')) fs.unlinkSync('bot-combined.log');
      if (fs.existsSync('bot-error.log')) fs.unlinkSync('bot-error.log');
      ctx.reply('Log berhasil dihapus.');
    } catch (e) {
      ctx.reply('Gagal menghapus log: ' + e.message);
    }
  });

  bot.command('helpadmin', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) {
      return ctx.reply('⚠️ Anda tidak memiliki izin untuk menggunakan perintah ini.', { parse_mode: 'Markdown' });
    }
    const helpMessage = `📋 *DAFTAR LENGKAP PERINTAH BOT*

👤 *UMUM & MENU UTAMA*
1. \`/start\` — Menampilkan ringkasan store & memulai bot
2. \`/menu\` — Membuka menu utama layanan VPN
3. \`/admin\` — Membuka panel dashboard admin
4. \`/helpadmin\` — Menampilkan daftar lengkap perintah ini

💰 *MANAJEMEN SALDO USER*
5. \`/addsaldo <user_id> <jumlah>\` — Menambah saldo user
6. \`/kurangisaldo <user_id> <jumlah>\` — Mengurangi saldo user
7. \`/resetsaldo <user_id>\` — Mereset saldo user menjadi 0
8. \`/ceksaldo <user_id>\` — Mengecek saldo user tertentu
9. \`/listsaldo\` — Menampilkan daftar saldo seluruh user

🏆 *RESELLER & TRIAL UNLIMITED*
10. \`/setreseller <user_id>\` — Mengubah role user menjadi Reseller
11. \`/unsetreseller <user_id>\` — Mengubah role Reseller menjadi Member
12. \`/listreseller\` — Menampilkan daftar seluruh Reseller
13. \`/inforeseller\` — Melihat aturan diskon, min topup & target reseller
14. \`/setdiskonreseller <persen>\` — Mengatur persen diskon Reseller
15. \`/resetdiskonreseller\` — Mereset diskon Reseller ke 0%
16. \`/setminupreseller <nominal>\` — Mengatur minimal topup auto-reseller
17. \`/settargetreseller <trx> <nominal>\` — Mengatur target bulanan reseller
18. \`/unlimitedtrial <user_id>\` — Memberi akses trial tanpa batas
19. \`/removeunlimitedtrial <user_id>\` — Mencabut akses trial unlimited
20. \`/listunlimitedtrial\` — Melihat daftar user trial unlimited

🖥️ *MANAJEMEN SERVER VPN*
21. \`/addserver\` — Menambahkan server VPN baru (interaktif)
22. \`/editharga <domain> <harian> [mingguan] [bulanan]\` — Edit harga server
23. \`/editnama <domain> <nama_baru>\` — Edit nama server
24. \`/editdomain <domain_lama> <domain_baru>\` — Edit domain server
25. \`/editauth <domain> <auth_baru>\` — Edit kunci auth API server
26. \`/editlimitquota <domain> <gb>\` — Edit batas kuota akun server
27. \`/editlimitip <domain> <limit>\` — Edit batas IP login server
28. \`/editlimitcreate <domain> <batas>\` — Edit batas maksimal pembuatan akun
29. \`/edittotalcreate <domain> <total>\` — Edit penghitung total akun dibuat

💳 *PEMBAYARAN & DEPOSIT (QRIS / DANA / GOPAY)*
30. \`/pending\` — Melihat daftar deposit QRIS yang masih pending
31. \`/verif <kode_unik>\` / \`/verifikasi <kode_unik>\` — Verifikasi manual deposit
32. \`/tesdana\` — Tes simulasi notifikasi webhook DANA
33. \`/setgopay\` — Mengatur & login integrasi akun GoPay Merchant
34. \`/tesgopay\` — Mengecek koneksi & mutasi GoPay Merchant

⚙️ *SISTEM & BROADCAST*
35. \`/broadcast <pesan>\` — Mengirim pesan siaran ke seluruh user
36. \`/vps\` / \`/sys\` — Monitoring CPU, RAM, Disk & service VPS
37. \`/hapuslog\` — Menghapus file log bot

💡 _Tips: Manajemen Cek User, Kick/Block, Auto-Kick Inaktif, Bonus Deposit & Tombol UI juga tersedia langsung di tombol_ \`/admin\`.`;
    return ctx.reply(helpMessage, { parse_mode: 'Markdown' });
  });

  bot.command('broadcast', async (ctx) => {
    if (!adminIds.includes(ctx.message.from.id)) {
      return ctx.reply('⚠️ Anda tidak memiliki izin untuk menggunakan perintah ini.', { parse_mode: 'Markdown' });
    }

    const reply = ctx.message.reply_to_message;
    const inputText = ctx.message.text.split(' ').slice(1).join(' ');

    if (!reply && !inputText) {
      return ctx.reply(
        '📌 *Cara menggunakan perintah broadcast:*\n\n' +
        '1. Balas pesan (teks/gambar/video/dokumen) lalu ketik /broadcast untuk menyiarkan media tersebut\n' +
        '2. Atau langsung kirim `/broadcast Pesanmu` untuk broadcast teks biasa\n\n' +
        'Contoh:\n`/broadcast Hallo semua!`',
        { parse_mode: 'Markdown' }
      );
    }

    db.all('SELECT user_id FROM users', [], async (err, rows) => {
      if (err) return ctx.reply('⚠️ Gagal mengambil daftar pengguna.');

      let success = 0;
      let failed = 0;

      for (const row of rows) {
        try {
          let sent;
          if (reply && reply.message_id) {
            sent = await bot.telegram.copyMessage(row.user_id, ctx.chat.id, reply.message_id);
          } else if (inputText) {
            sent = await bot.telegram.sendMessage(row.user_id, inputText, {
              parse_mode: 'Markdown',
              reply_markup: {
                inline_keyboard: [[{ text: '🌐 WhatsApp Admin', url: `https://wa.me/${ADMIN_WA}` }]],
              },
            });
          }

          const messageIdToPin = sent?.message_id || sent;
          if (messageIdToPin) {
            try { await bot.telegram.pinChatMessage(row.user_id, messageIdToPin, { disable_notification: false }); } catch (e) {}
          }
          success++;
        } catch (error) {
          failed++;
          if (error.response?.error_code === 429) {
            const retryAfter = error.response.parameters?.retry_after || 5;
            await new Promise((resolve) => setTimeout(resolve, (retryAfter + 1) * 1000));
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      ctx.reply(`📣 Broadcast selesai!\n✅ Berhasil: ${success}\n❌ Gagal: ${failed}`);
    });
  });

  bot.action('statistik_penjualan', async (ctx) => {
    await ctx.answerCbQuery();
    const today = new Date();
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).toISOString();
    const startOfWeek = new Date(new Date().setDate(today.getDate() - today.getDay())).toISOString();
    const startOf7Days = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1).toISOString();

    db.all('SELECT tipe_akun, COUNT(*) AS jumlah, SUM(harga) AS total_harga FROM log_penjualan GROUP BY tipe_akun', [], (err, rows) => {
      if (err || rows.length === 0) return ctx.reply('⚠️ Belum ada data penjualan.');

      let totalAkun = 0;
      let totalUang = 0;
      const hasil = rows.map((r) => {
        totalAkun += r.jumlah;
        totalUang += r.total_harga;
        return `📦 *${r.tipe_akun.toUpperCase()}*\nJumlah Terjual: ${r.jumlah}\nTotal: ${formatRupiah(r.total_harga)}`;
      }).join('\n\n');

      db.get('SELECT SUM(harga) AS total FROM log_penjualan WHERE waktu_transaksi >= ?', [startOfToday], (e1, todayRow) => {
        db.get('SELECT SUM(harga) AS total FROM log_penjualan WHERE waktu_transaksi >= ?', [startOf7Days], (e2, week7Row) => {
          db.get('SELECT SUM(harga) AS total FROM log_penjualan WHERE waktu_transaksi >= ?', [startOfWeek], (e3, weekRow) => {
            db.get('SELECT SUM(harga) AS total FROM log_penjualan WHERE waktu_transaksi >= ?', [startOfMonth], (e4, monthRow) => {
              const message =
                `📊 *Statistik Penjualan per Tipe Akun:*\n\n${hasil}\n\n` +
                `🧾 *Total Semua Akun Terjual:* ${totalAkun}\n` +
                `💰 *Total Uang Masuk:* ${formatRupiah(totalUang)}\n\n` +
                `📅 *Hari Ini:* ${formatRupiah(todayRow?.total || 0)}\n` +
                `📈 *7 Hari Terakhir:* ${formatRupiah(week7Row?.total || 0)}\n` +
                `🗓️ *Minggu Ini:* ${formatRupiah(weekRow?.total || 0)}\n` +
                `📆 *Bulan Ini:* ${formatRupiah(monthRow?.total || 0)}`;
              ctx.reply(message, { parse_mode: 'Markdown' });
            });
          });
        });
      });
    });
  });

  bot.action('toggle_topup_saldo', async (ctx) => {
    await ctx.answerCbQuery();
    const config = loadButtonConfig();
    config.topup_saldo = !config.topup_saldo;
    saveButtonConfig(config);
    await sendAdminMenu(ctx);
  });

  bot.action('toggle_topup_saweria', async (ctx) => {
    await ctx.answerCbQuery();
    const config = loadButtonConfig();
    config.topup_saweria = !config.topup_saweria;
    saveButtonConfig(config);
    await sendAdminMenu(ctx);
  });

  bot.action(/^toggle_trial_btn_(on|off)$/, async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    const newStatus = ctx.match[1] === 'on' ? 1 : 0;

    db.run('UPDATE ui_config SET show_trial_button = ? WHERE id = 1', [newStatus], async (err) => {
      if (err) return ctx.answerCbQuery('❌ Gagal mengubah status.');
      await ctx.answerCbQuery('✅ Status tombol trial diperbarui.');
      try { await ctx.telegram.deleteMessage(ctx.chat.id, ctx.callbackQuery.message.message_id); } catch (e) {}
      await sendAdminMenu(ctx);
    });
  });

  bot.action(/toggle_sewascript_btn_(on|off)/, async (ctx) => {
    const newValue = ctx.match[1] === 'on' ? 1 : 0;
    db.run('UPDATE ui_config SET show_sewa_script_button = ? WHERE id = 1', [newValue], (err) => {
      if (err) return ctx.answerCbQuery('Gagal mengubah status tombol.');
      ctx.answerCbQuery(`Tombol Sewa Script ${newValue === 1 ? 'diaktifkan ✅' : 'dinonaktifkan ❌'}`);
      return sendAdminMenu(ctx);
    });
  });

  bot.action('bonus_topup_setting', async (ctx) => {
    await ctx.answerCbQuery();
    db.get('SELECT * FROM bonus_config WHERE id = 1', (err, row) => {
      if (err || !row) return ctx.reply('❌ Gagal mengambil pengaturan bonus.');
      ctx.reply(
        `⚙️ *Pengaturan Bonus Top Up*\n\nStatus: *${row.enabled ? 'Aktif ✅' : 'Nonaktif ❌'}*\nMinimal TopUp: *Rp${row.min_topup}*\nBonus: *${row.bonus_percent}%*\n\nKlik tombol di bawah ini untuk mengatur:`,
        {
          parse_mode: 'Markdown',
          reply_markup: { inline_keyboard: [[{ text: '🔧 Atur Bonus TopUp', callback_data: 'atur_bonus_topup' }]] },
        }
      );
    });
  });

  bot.action('atur_bonus_topup', async (ctx) => {
    await ctx.answerCbQuery();
    userState[ctx.from.id] = { step: 'atur_bonus_input' };
    await ctx.reply('✍️ Kirim format:\n`on|off <minimal_topup> <persen_bonus>`\n\nContoh:\n`on 10000 25`', { parse_mode: 'Markdown' });
  });

  bot.action('log_bonus_topup', async (ctx) => {
    await ctx.answerCbQuery();
    db.all('SELECT * FROM bonus_log ORDER BY id DESC LIMIT 10', [], (err, rows) => {
      if (err || rows.length === 0) return ctx.reply('⚠️ Belum ada data bonus');
      let isi = rows.map((row, i) => {
        const username = row.username ? `\`${row.username}\`` : `\`${row.user_id}\``;
        const ts = new Date(row.timestamp).toLocaleString('id-ID', { hour12: false });
        return `━━━━━━━━━━━━━━\n🔹 *${i + 1}*\n👤 User: ${username}\n🆔 ID: \`${row.user_id}\`\n💰 TopUp: *Rp${row.amount}*\n🎁 Bonus: *Rp${row.bonus}*\n⏰ ${ts}`;
      }).join('\n\n') + '\n━━━━━━━━━━━━━━';

      ctx.reply(`✨ *Riwayat Bonus Top Up*\n_10 Data Terbaru_\n\n${isi}`, { parse_mode: 'Markdown' });
    });
  });

  bot.action('log_topup', async (ctx) => {
    await ctx.answerCbQuery();
    db.all('SELECT * FROM topup_log ORDER BY id DESC LIMIT 10', [], (err, rows) => {
      if (err || rows.length === 0) return ctx.reply('⚠️ Belum ada data topup');
      let isi = rows.map((row, i) => {
        const username = row.username ? `\`${row.username}\`` : `\`${row.user_id}\``;
        const ts = new Date(row.waktu).toLocaleString('id-ID', { hour12: false });
        return `━━━━━━━━━━━━━━\n🔹 *${i + 1}*\n👤 User: ${username}\n🆔 ID: \`${row.user_id}\`\n💰 TopUp: *Rp${row.amount}*\n⏰ ${ts}`;
      }).join('\n\n') + '\n━━━━━━━━━━━━━━';

      ctx.reply(`💳 *Riwayat Top Up*\n_10 Data Terbaru_\n\n${isi}`, { parse_mode: 'Markdown' });
    });
  });

  bot.action(/^toggle_gopay_btn_(0|1)$/, async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    const nextVal = parseInt(ctx.match[1], 10);
    await ctx.answerCbQuery(nextVal === 1 ? 'QRIS GoPay diaktifkan' : 'QRIS GoPay dinonaktifkan');
    db.run('UPDATE ui_config SET show_gopay_button = ? WHERE id = 1', [nextVal], (err) => {
      if (err) return ctx.reply('Gagal mengubah status QRIS GoPay.');
      return sendAdminMenu(ctx);
    });
  });

  bot.action('set_trial_min_saldo', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    await ctx.answerCbQuery();
    db.get('SELECT trial_min_saldo FROM ui_config WHERE id = 1', (err, row) => {
      const cur = Number(row?.trial_min_saldo || 0);
      userState[ctx.from.id] = { step: 'input_trial_min_saldo' };
      ctx.reply(
        '\uD83D\uDCB0 *Pengaturan Minimal Saldo Trial*\n\nMinimal saldo saat ini: *Rp' + cur.toLocaleString('id-ID') + '*\n\nKirim angka minimal saldo baru (contoh: `5000`, atau `0`):',
        { parse_mode: 'Markdown', reply_markup: { inline_keyboard: [[{ text: '\uD83D\uDD19 Batal', callback_data: 'admin_menu_back' }]] } }
      );
    });
  });

  bot.action('set_trial_limit_role', async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    await ctx.answerCbQuery();
    db.get('SELECT trial_limit_member, trial_limit_reseller FROM ui_config WHERE id = 1', (err, row) => {
      const mLim = row?.trial_limit_member != null ? row.trial_limit_member : 2;
      const rLim = row?.trial_limit_reseller != null ? row.trial_limit_reseller : 5;
      userState[ctx.from.id] = { step: 'input_trial_limit_role' };
      ctx.reply(
        '\uD83C\uDFAF *Batas Create Trial Harian*\n\nSaat ini: Member *' + mLim + 'x/hari* | Reseller *' + rLim + 'x/hari*\n\nKirim format: `<member> <reseller>` (contoh: `2 5`):',
        { parse_mode: 'Markdown', reply_markup: { inline_keyboard: [[{ text: '\uD83D\uDD19 Batal', callback_data: 'admin_menu_back' }]] } }
      );
    });
  });

  registerAdminAccounts(bot);
  bot.action('admin_menu_back', async (ctx) => {
    delete userState[ctx.from.id];
    await ctx.answerCbQuery();
    return sendAdminMenu(ctx);
  });

  bot.on('text', async (ctx, next) => {
    const userId = ctx.from.id;
    const teks = ctx.message?.text?.trim();
    const state = userState[userId];
    if (!teks || teks.startsWith('/') || !state) return next();

    if (state.step === 'adm_input_autokick_days') {
      if (!adminIds.includes(userId)) return next();
      const parts = teks.trim().split(/\s+/);
      const daysVal = parseInt(parts[0], 10);
      const minTrxVal = parts.length > 1 ? parseInt(parts[1], 10) : 1;
      if (isNaN(daysVal) || daysVal < 0 || (daysVal > 0 && (isNaN(minTrxVal) || minTrxVal < 1))) {
        return ctx.reply(
          '❌ Format tidak valid. Kirim `<hari> <min_transaksi>` (contoh: `30 1`), atau `0` untuk mematikan.',
          { parse_mode: 'Markdown' }
        );
      }
      const saved = await setAutoKickConfig(daysVal, minTrxVal);
      delete userState[userId];
      await ctx.reply(
        saved.days > 0
          ? `✅ *Auto-Kick diatur: Minimal ${saved.minTrx} transaksi dalam ${saved.days} hari.*\n_(Member yang transaksinya < ${saved.minTrx} dalam ${saved.days} hari otomatis dikunci akses botnya; saldo & akun VPN tetap aktif.)_`
          : '✅ *Auto-Kick Member Tidak Aktif dimatikan (OFF).*',
        { parse_mode: 'Markdown' }
      );
      return renderAdminUserList(ctx, 1, 'all');
    }
    if (state.step === 'input_trial_min_saldo') {
      if (!adminIds.includes(userId)) return next();
      const val = parseInt(teks.replace(/[^\d]/g, ''), 10);
      if (isNaN(val) || val < 0) return ctx.reply('Nominal tidak valid. Masukkan angka >= 0.');
      db.run('UPDATE ui_config SET trial_min_saldo = ? WHERE id = 1', [val], (err) => {
        if (err) return ctx.reply('Gagal menyimpan minimal saldo trial.');
        delete userState[userId];
        ctx.reply('\u2705 Minimal saldo trial diatur ke *Rp' + val.toLocaleString('id-ID') + '*.', {
          parse_mode: 'Markdown',
          reply_markup: { inline_keyboard: [[{ text: '\uD83D\uDD19 Menu Admin', callback_data: 'admin_menu_back' }]] },
        });
      });
      return;
    }

    if (state.step === 'input_trial_limit_role') {
      if (!adminIds.includes(userId)) return next();
      const parts = teks.split(/\s+/);
      const mLim = parseInt(parts[0], 10);
      const rLim = parseInt(parts[1], 10);
      if (parts.length < 2 || isNaN(mLim) || isNaN(rLim) || mLim < 0 || rLim < 0) {
        return ctx.reply('Format salah. Contoh: `2 5`', { parse_mode: 'Markdown' });
      }
      db.run('UPDATE ui_config SET trial_limit_member = ?, trial_limit_reseller = ? WHERE id = 1', [mLim, rLim], (err) => {
        if (err) return ctx.reply('Gagal menyimpan batas trial.');
        delete userState[userId];
        ctx.reply('\u2705 Batas trial harian: Member *' + mLim + 'x/hari*, Reseller *' + rLim + 'x/hari*.', {
          parse_mode: 'Markdown',
          reply_markup: { inline_keyboard: [[{ text: '\uD83D\uDD19 Menu Admin', callback_data: 'admin_menu_back' }]] },
        });
      });
      return;
    }

    if (state.step !== 'atur_bonus_input') {
      return next();
    }

    const [status, minStr, persenStr] = teks.split(/\s+/);
    const min = parseInt(minStr, 10);
    const persen = parseInt(persenStr, 10);

    if (!status || isNaN(min) || isNaN(persen)) {
      return ctx.reply('⚠️ Format salah. Gunakan: `on|off <minimal_topup> <persen_bonus>`\nContoh: `on 10000 25`', { parse_mode: 'Markdown' });
    }

    const enabled = status.toLowerCase() === 'on' ? 1 : 0;
    db.run('UPDATE bonus_config SET enabled = ?, min_topup = ?, bonus_percent = ? WHERE id = 1', [enabled, min, persen], (err) => {
      if (err) return ctx.reply('❌ Gagal menyimpan pengaturan bonus.');
      ctx.reply(`✅ Bonus Top Up *${enabled ? 'Aktif' : 'Nonaktif'}*\n📌 Minimal Top Up: Rp${min}\n🎁 Bonus: ${persen}%`, { parse_mode: 'Markdown' });
      delete userState[userId];
    });
  });
}

module.exports = {
  registerAdminMenu,
  sendAdminMenu,
};
