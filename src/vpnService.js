const axios = require('axios');
const QRCode = require('qrcode');
const {
  db,
  logger,
  adminIds,
  primaryAdminId,
  NAMA_STORE,
  DATA_QRIS_DANA,
  userState,
} = require('./config');
const {
  showLoading,
  getBotGroupData,
  getIspNameFromExternalSource,
  censorAccountUsername,
  getLastTransactionNumber,
  getUserSaldo,
  generateRandomAmount,
  generateDynamicQRIS,
} = require('./utils');

const {
  trialssh,
  trialvmess,
  trialvless,
  trialtrojan,
  trialnoobz,
  createssh,
  createvmess,
  createvless,
  createtrojan,
  createnoobz,
} = require('../modules/create');

const {
  renewssh,
  renewvmess,
  renewvless,
  renewtrojan,
  renewnoobz,
} = require('../modules/renew');
const { switchProtocol } = require('../modules/switchProto');
const {
  saveUserVpnAccount,
  extendUserVpnAccount,
  updateSwitchedVpnAccount,
  verifyAccountOwnership,
  registerUserAccounts,
} = require('../modules/userAccounts');

async function handleServiceAction(ctx, action) {
  let keyboard;
  if (action === 'trial') {
    keyboard = [
      [{ text: '💠 Vmess', callback_data: 'trial_vmess' }, { text: '💠 Vless', callback_data: 'trial_vless' }],
      [{ text: '💠 Trojan', callback_data: 'trial_trojan' }, { text: '💠 SSH', callback_data: 'trial_ssh' }],
      [{ text: '💠 NoobzVPN', callback_data: 'trial_noobz' }],
      [{ text: '🔙 Kembali', callback_data: 'send_main_menu' }],
    ];
  } else if (action === 'create') {
    keyboard = [
      [{ text: '✨ Vmess', callback_data: 'create_vmess' }, { text: '✨ Vless', callback_data: 'create_vless' }],
      [{ text: '✨ Trojan', callback_data: 'create_trojan' }, { text: '✨ SSH', callback_data: 'create_ssh' }],
      [{ text: '✨ NoobzVPN', callback_data: 'create_noobz' }],
      [{ text: '🔙 Kembali', callback_data: 'send_main_menu' }],
    ];
  } else if (action === 'sewascript') {
    keyboard = [
      [{ text: '🥇 Regist IP', callback_data: 'sewascript_daftar' }, { text: '🥈 Renew IP', callback_data: 'sewascript_perpanjang' }],
      [{ text: '🔙 Kembali', callback_data: 'send_main_menu' }],
    ];
  } else if (action === 'renew') {
    keyboard = [
      [{ text: '♻️ Vmess', callback_data: 'renew_vmess' }, { text: '♻️ Vless', callback_data: 'renew_vless' }],
      [{ text: '♻️ Trojan', callback_data: 'renew_trojan' }, { text: '♻️ SSH', callback_data: 'renew_ssh' }],
      [{ text: '♻️ NoobzVPN', callback_data: 'renew_noobz' }],
      [{ text: '🔙 Kembali', callback_data: 'send_main_menu' }],
    ];
  }

  try {
    await ctx.editMessageReplyMarkup({ inline_keyboard: keyboard });
    logger.info(`${action} service menu sent`);
  } catch (error) {
    if (error.response && error.response.error_code === 400) {
      await ctx.reply(`Pilih jenis layanan yang ingin Anda ${action}:`, {
        reply_markup: { inline_keyboard: keyboard },
      });
    } else {
      logger.error(`Error saat mengirim menu ${action}:`, error);
    }
  }
}

async function startSelectServer(ctx, action, type, page = 0) {
  try {
    logger.info(`Memulai proses ${action} untuk ${type} di halaman ${page + 1}`);
    const userId = ctx.from.id;

    const userRole = await new Promise((resolve, reject) => {
      db.get('SELECT role FROM users WHERE user_id = ?', [userId], (err, row) => {
        if (err) reject(err);
        else resolve(row ? row.role : 'member');
      });
    });

    let resellerDiscount = 0;
    if (userRole === 'reseller') {
      resellerDiscount = await new Promise((resolve, reject) => {
        db.get('SELECT discount_percent FROM reseller_config WHERE id = 1', (err, row) => {
          if (err) reject(err);
          else resolve(row ? row.discount_percent : 0);
        });
      });
    }

    db.all('SELECT * FROM Server', [], (err, servers) => {
      if (err || servers.length === 0) {
        return ctx.reply('⚠️ *PERHATIAN!* Tidak ada server yang tersedia saat ini. Coba lagi nanti!', { parse_mode: 'Markdown' });
      }

      const serversPerPage = 6;
      const totalPages = Math.ceil(servers.length / serversPerPage);
      const currentPage = Math.min(Math.max(page, 0), totalPages - 1);
      const start = currentPage * serversPerPage;
      const currentServers = servers.slice(start, start + serversPerPage);

      const keyboard = [];
      for (let i = 0; i < currentServers.length; i += 2) {
        const row = [];
        const server1 = currentServers[i];
        const server2 = currentServers[i + 1];
        row.push({ text: `${server1.nama_server}`, callback_data: `${action}_username_${type}_${server1.id}` });
        if (server2) {
          row.push({ text: `${server2.nama_server}`, callback_data: `${action}_username_${type}_${server2.id}` });
        }
        keyboard.push(row);
      }

      const navButtons = [];
      if (totalPages > 1) {
        if (currentPage > 0) navButtons.push({ text: '⬅️ Back', callback_data: `navigate_${action}_${type}_${currentPage - 1}` });
        if (currentPage < totalPages - 1) navButtons.push({ text: '➡️ Next', callback_data: `navigate_${action}_${type}_${currentPage + 1}` });
      }
      if (navButtons.length > 0) keyboard.push(navButtons);
      keyboard.push([{ text: '🔙 Kembali ke Menu Utama', callback_data: 'send_main_menu' }]);

      const serverList = currentServers.map(server => {
        let hargaHarian = Number(server.harga) || 0;
        let hargaMingguan = Number(server.harga_mingguan) > 0 ? Number(server.harga_mingguan) : (hargaHarian * 7);
        let hargaBulanan = Number(server.harga_bulanan) > 0 ? Number(server.harga_bulanan) : (hargaHarian * 30);
        if (userRole === 'reseller' && resellerDiscount > 0) {
          hargaHarian = Math.floor(hargaHarian * (100 - resellerDiscount) / 100);
          hargaMingguan = Math.floor(hargaMingguan * (100 - resellerDiscount) / 100);
          hargaBulanan = Math.floor(hargaBulanan * (100 - resellerDiscount) / 100);
        }
        const isFull = server.total_create_akun >= server.batas_create_akun;
        return `━━━━━━━━━━━━━━━━━━━━━━
` +
               `🌏 *${server.nama_server}*
` +
               `━━━━━━━━━━━━━━━━━━━━━━
` +
               `🏷️ Harga Harian: Rp${hargaHarian}
` +
               `📆 Harga Mingguan: Rp${hargaMingguan}
` +
               `📅 Harga Bulanan: Rp${hargaBulanan}
` +
               `🌤 Quota: ${server.quota}GB\n` +
               `🚀 Limit IP: ${server.iplimit} IP\n` +
               (isFull ? `⚠️ *Server Penuh*` : `👥 Total Create Akun: ${server.total_create_akun}/${server.batas_create_akun}`);
      }).join('\n\n');

      const textOut = `📋 *List Server (Halaman ${currentPage + 1} dari ${totalPages}):*\n\n${serverList}`;
      if (ctx.updateType === 'callback_query') {
        ctx.editMessageText(textOut, { reply_markup: { inline_keyboard: keyboard }, parse_mode: 'Markdown' });
      } else {
        ctx.reply(textOut, { reply_markup: { inline_keyboard: keyboard }, parse_mode: 'Markdown' });
      }

      userState[userId] = { step: `${action}_username_${type}`, page: currentPage };
    });
  } catch (error) {
    logger.error(`❌ Error saat memulai proses ${action} untuk ${type}:`, error);
    await ctx.reply('❌ *GAGAL!* Terjadi kesalahan saat memproses permintaan Anda. Silahkan coba lagi nanti.', { parse_mode: 'Markdown' });
  }
}

async function handleTrial(ctx, type, serverId) {
  try {
    const username = `trial${Math.floor(Math.random() * 10000)}`;
    const password = Math.random().toString(36).slice(-6);
    const exp = 1;
    const quota = 1;
    const iplimit = 1;

    let msg;
    switch (type) {
      case 'vmess': msg = await trialvmess(username, exp, quota, iplimit, serverId); break;
      case 'vless': msg = await trialvless(username, exp, quota, iplimit, serverId); break;
      case 'trojan': msg = await trialtrojan(username, exp, quota, iplimit, serverId); break;
      case 'ssh': msg = await trialssh(username, password, exp, iplimit, serverId); break;
      case 'noobz': msg = await trialnoobz(username, password, exp, quota, iplimit, serverId); break;
      default: msg = '❌ *Tipe layanan tidak dikenali.*';
    }

    if (msg) {
      if (typeof msg === 'string' && !msg.toLowerCase().includes('gagal') && !msg.toLowerCase().includes('error')) {
        const mUser = msg.match(/\*Username\*\s*:\s*`([^`]+)`/i);
        const realUser = mUser ? mUser[1] : username;
        saveUserVpnAccount({
          userId: ctx.from.id,
          serverId,
          protocol: type,
          username: realUser,
          password,
          isTrial: 1,
          expDays: exp,
        });
      }
      await ctx.reply(msg, { parse_mode: 'Markdown' });
    }
  } catch (error) {
    logger.error(`❌ Error trial ${type}:`, error);
    await ctx.reply('❌ *Gagal membuat akun trial. Silahkan coba lagi nanti.*', { parse_mode: 'Markdown' });
  } finally {
    delete userState[ctx.from.id];
    delete userState[ctx.chat.id];
  }
}

async function sendTransactionLogToGroup({
  trxNumber,
  userRole,
  tgUsername,
  tgUserId,
  serverName,
  ispName,
  domainName,
  accountUsername,
  serviceName,
  limitQuota,
  limitLogin,
  trxType,
  activeDays,
  costValue,
  hargaNormalPerHari,
  saldoDikurangi,
  userSaldoNow,
  dateLabel,
  timeLabel,
}) {
  const groupData = getBotGroupData();
  if (!groupData || !groupData.chatId || !groupData.keyGroup) {
    logger.warn('❌ Data grup tidak lengkap (chatId atau keyGroup), notifikasi tidak dikirim.');
    return;
  }

  let statusEmoji = '👤';
  let statusText = 'Member';
  if (userRole === 'admin') { statusEmoji = '👑'; statusText = 'Admin'; }
  else if (userRole === 'reseller') { statusEmoji = '🏆'; statusText = 'Reseller'; }

  const censoredAccountUsername = censorAccountUsername(accountUsername);

  const message =
`╭──────────────╮
   📦 TRANSAKSI BERHASIL 📦
╰──────────────╯

\`\`\`
📒 No Trx       : #${trxNumber}
🌀 Status       : ${statusText} ${statusEmoji}
👤 Username     : ${tgUsername}
🆔 ID           : ${tgUserId}

🌐 Server       : ${serverName}
📡 ISP          : ${ispName}
🔗 Domain/IP    : ${domainName}
🙍 Nama         : ${censoredAccountUsername}

📦 Produk       : ${serviceName}
📊 Limit Quota  : ${limitQuota} GB
📱 Limit Login  : ${limitLogin} HP
⚙️ Tipe         : ${trxType}
⏳ Durasi Akun  : ${activeDays} Hari — Rp.${costValue.toLocaleString('id-ID')}
💲 Normal/Hari  : Rp.${hargaNormalPerHari.toLocaleString('id-ID')}

💳 Dibayar      : Rp.${saldoDikurangi.toLocaleString('id-ID')}
💰 Saldo Now    : Rp.******

📅 Tanggal      : ${dateLabel}
⏰ Waktu        : ${timeLabel}
\`\`\`

━━━━━━━━━━━━━━
📝 Catatan: Simpan nomor transaksi untuk support
━━━━━━━━━━━━━━`;

  try {
    await axios.post(`https://api.telegram.org/bot${groupData.keyGroup}/sendMessage`, {
      chat_id: groupData.chatId,
      text: message,
      parse_mode: 'MarkdownV2',
    });
    logger.info(`✅ Log transaksi #${trxNumber} dikirim ke grup ${groupData.chatId}`);
  } catch (err) {
    logger.error(`❌ Gagal kirim log transaksi ke grup: ${err.response?.data?.description || err.message}`);
  }
}

async function afterAccountTransaction({
  userId,
  username,
  produk,
  serverId,
  jenis,
  durasi,
  accountUsername,
  overrideTotalHarga = null,
}) {
  try {
    const now = new Date();
    const serverDetails = await new Promise((resolve, reject) => {
      db.get('SELECT nama_server, harga, domain, quota, iplimit FROM Server WHERE id = ?', [serverId], (err, row) => {
        if (err) return reject(err);
        resolve(row || {});
      });
    });

    const serverNamaTampilan = serverDetails.nama_server || '-';
    const hargaPerHari = serverDetails.harga || 0;
    const domainServer = serverDetails.domain || '-';
    const quotaServer = serverDetails.quota || 0;
    const iplimitServer = serverDetails.iplimit || 0;
    const ispServer = await getIspNameFromExternalSource(domainServer);

    let totalHarga = overrideTotalHarga !== null ? overrideTotalHarga : hargaPerHari * durasi;

    const userRole = await new Promise((resolve) => {
      db.get('SELECT role FROM users WHERE user_id = ?', [userId], (err, row) => {
        resolve(row ? row.role : 'member');
      });
    });

    if (overrideTotalHarga === null && userRole === 'reseller') {
      const resellerDiscount = await new Promise((resolve) => {
        db.get('SELECT discount_percent FROM reseller_config WHERE id = 1', (err, row) => {
          resolve(!err && row ? row.discount_percent : 0);
        });
      });
      totalHarga = Math.floor(totalHarga * (100 - resellerDiscount) / 100);
    }

    const trxNumber = await getLastTransactionNumber();
    const saldo = await getUserSaldo(userId);

    const tanggal = now.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).replace(/\//g, '.');

    const waktu = now.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    }).replace(/\./g, ':') + ' WIB';

    await sendTransactionLogToGroup({
      trxNumber,
      userRole: adminIds.includes(userId) ? 'admin' : userRole,
      tgUsername: username ? (username.startsWith('@') ? username : `@${username}`) : 'Tidak tersedia',
      tgUserId: userId,
      serverName: serverNamaTampilan,
      ispName: ispServer,
      domainName: domainServer,
      accountUsername,
      serviceName: produk || 'Tidak diketahui',
      limitQuota: quotaServer,
      limitLogin: iplimitServer,
      trxType: jenis || 'Create',
      activeDays: durasi || 0,
      costValue: totalHarga || 0,
      hargaNormalPerHari: hargaPerHari || 0,
      saldoDikurangi: totalHarga || 0,
      userSaldoNow: saldo || 0,
      dateLabel: tanggal,
      timeLabel: waktu,
    });
  } catch (error) {
    logger.error(`❌ Error afterAccountTransaction user ${userId}:`, error?.stack || error?.message || error);
  }
}

// Eksekusi pembuatan / perpanjangan VPN (dipakai baik untuk bayar saldo maupun QRIS langsung)
async function executeVpnProvisioning(bot, {
  userId,
  username,
  serverId,
  vpnType,
  actionType,
  vpnUsername,
  vpnPassword,
  exp,
  totalHarga,
  deductBalance = false,
  paymentMethodLabel = 'Saldo',
}) {
  const server = await new Promise((resolve) => {
    db.get('SELECT quota, iplimit, harga, nama_server, domain FROM Server WHERE id = ?', [serverId], (err, row) => {
      resolve(err ? null : row);
    });
  });

  if (!server) {
    return { success: false, message: '❌ *Server tidak ditemukan.*' };
  }

  const userRole = await new Promise((resolve) => {
    db.get('SELECT role FROM users WHERE user_id = ?', [userId], (err, row) => {
      resolve(row ? row.role : 'member');
    });
  });

  let msg;
  let successAction = false;
  const actionTypeLabel = actionType === 'create' ? 'Buat Akun' : 'Perpanjang Akun';

  try {
    if (actionType === 'create') {
      switch (vpnType) {
        case 'vmess': msg = await createvmess(vpnUsername, exp, server.quota, server.iplimit, serverId); break;
        case 'vless': msg = await createvless(vpnUsername, exp, server.quota, server.iplimit, serverId); break;
        case 'trojan': msg = await createtrojan(vpnUsername, exp, server.quota, server.iplimit, serverId); break;
        case 'ssh': msg = await createssh(vpnUsername, vpnPassword, exp, server.iplimit, serverId); break;
        case 'noobz': msg = await createnoobz(vpnUsername, vpnPassword, exp, server.quota, server.iplimit, serverId); break;
        default: msg = '❌ *Tipe layanan tidak dikenali.*'; break;
      }
    } else if (actionType === 'renew') {
      switch (vpnType) {
        case 'vmess': msg = await renewvmess(vpnUsername, exp, server.quota, server.iplimit, serverId); break;
        case 'vless': msg = await renewvless(vpnUsername, exp, server.quota, server.iplimit, serverId); break;
        case 'trojan': msg = await renewtrojan(vpnUsername, exp, server.quota, server.iplimit, serverId); break;
        case 'ssh': msg = await renewssh(vpnUsername, exp, server.iplimit, serverId); break;
        case 'noobz': msg = await renewnoobz(vpnUsername, exp, server.quota, server.iplimit, serverId); break;
        default: msg = '❌ *Tipe layanan tidak dikenali.*'; break;
      }
    }

    if (msg && typeof msg === 'string' && !msg.toLowerCase().includes('gagal') && !msg.toLowerCase().includes('error')) {
      successAction = true;
    } else {
      msg = msg || `❌ Gagal ${actionTypeLabel} akun. Mohon coba lagi atau hubungi admin.`;
    }
  } catch (e) {
    logger.error(`Error saat ${actionTypeLabel} akun ${vpnType}:`, e.message);
    msg = '❌ Terjadi kesalahan internal saat memproses akun Anda. Mohon coba lagi nanti.';
    successAction = false;
  }

  if (!successAction) {
    return { success: false, message: msg };
  }

  if (deductBalance) {
    db.run('UPDATE users SET saldo = saldo - ? WHERE user_id = ?', [totalHarga, userId], (errDeduct) => {
      if (errDeduct) {
        logger.error('⚠️ Kesalahan saat mengurangi saldo pengguna:', errDeduct.message);
        bot.telegram.sendMessage(primaryAdminId, `🚨 *PERHATIAN: SALDO GAGAL DIKURANGI!*
User ID: \`${userId}\`
Produk: ${vpnType.toUpperCase()}
Jumlah: Rp${totalHarga.toLocaleString('id-ID')}`, { parse_mode: 'Markdown' }).catch(() => {});
      }
    });
  }

  db.run('UPDATE Server SET total_create_akun = total_create_akun + 1 WHERE id = ?', [serverId]);

  db.run(`INSERT INTO log_penjualan (
    user_id, username, nama_server, tipe_akun, harga, masa_aktif_hari, waktu_transaksi, action_type, user_role
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    userId,
    username || '',
    server.nama_server || 'Unknown',
    vpnType,
    totalHarga,
    exp,
    new Date().toISOString(),
    actionType,
    userRole,
  ]);

  if (actionType === 'create') {
    saveUserVpnAccount({
      userId,
      serverId,
      protocol: vpnType,
      username: vpnUsername,
      password: vpnPassword || '',
      isTrial: 0,
      expDays: exp,
    });
  } else if (actionType === 'renew') {
    extendUserVpnAccount({
      userId,
      serverId,
      protocol: vpnType,
      username: vpnUsername,
      addDays: exp,
    });
  }
  await afterAccountTransaction({
    userId,
    username,
    produk: vpnType.toUpperCase(),
    serverId,
    jenis: `${actionTypeLabel} (${paymentMethodLabel})`,
    durasi: exp,
    accountUsername: vpnUsername,
    overrideTotalHarga: totalHarga,
  });

  return { success: true, message: msg };
}

// Dipanggil ketika QRIS tagihan VPN langsung dibayar (otomatis webhook DANA maupun approve admin)
async function fulfillDirectVpnQrisOrder(bot, uniqueCode, paymentMethodLabel = 'QRIS Bisnis DANA') {
  const order = global.pendingVpnOrders?.[uniqueCode];
  if (!order || order.status !== 'pending') return false;

  order.status = 'processing';

  if (order.qrMessageId) {
    try {
      await bot.telegram.deleteMessage(order.userId, order.qrMessageId);
    } catch (e) {}
  }

  await bot.telegram.sendMessage(
    order.userId,
    `✅ *Pembayaran Diterima (${paymentMethodLabel})!*\n⏳ Sedang memproses pembuatan akun *${order.vpnType.toUpperCase()}* Anda...`,
    { parse_mode: 'Markdown' }
  ).catch(() => {});

  const result = await executeVpnProvisioning(bot, {
    userId: order.userId,
    username: order.username,
    serverId: order.serverId,
    vpnType: order.vpnType,
    actionType: order.actionType,
    vpnUsername: order.vpnUsername,
    vpnPassword: order.vpnPassword,
    exp: order.exp,
    totalHarga: order.baseAmount,
    deductBalance: false,
    paymentMethodLabel,
  });

  delete global.pendingVpnOrders[uniqueCode];
  db.run('DELETE FROM pending_vpn_orders WHERE unique_code = ?', [uniqueCode]);

  if (result.success) {
    await bot.telegram.sendMessage(order.userId, result.message, { parse_mode: 'Markdown' }).catch(() => {});
  } else {
    // Jika pembuatan akun gagal setelah pembayaran masuk, kembalikan tagihan ke saldo user agar dana tidak hilang
    db.run('UPDATE users SET saldo = saldo + ? WHERE user_id = ?', [order.baseAmount, order.userId]);
    await bot.telegram.sendMessage(
      order.userId,
      `${result.message}\n\n💰 *Dana sebesar Rp${order.baseAmount.toLocaleString('id-ID')} telah otomatis dikembalikan ke saldo akun Anda.*`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});
  }

  return true;
}

// Membuat invoice QRIS Bisnis DANA sesuai tagihan VPN ketika saldo user 0 / tidak cukup
async function createDirectVpnQrisOrder(ctx, {
  server,
  serverId,
  vpnType,
  actionType,
  vpnUsername,
  vpnPassword,
  exp,
  totalHarga,
  currentSaldo,
}) {
  const userId = ctx.from.id;
  const username = ctx.from.username || `user_${userId}`;
  const uniqueCode = `vpn-${userId}-${Date.now()}`;
  const payAmount = generateRandomAmount(totalHarga);

  try {
    const dynamicQris = generateDynamicQRIS(DATA_QRIS_DANA, payAmount);
    const qrBuffer = await QRCode.toBuffer(dynamicQris, { width: 420, margin: 2 });

    const actionLabel = actionType === 'create' ? 'Buat Akun Baru' : 'Perpanjang Akun';
    const caption = [
      `┏━━━━━━━━━━━━━━━━━━━━━┓`,
      `    🧾 *TAGIHAN QRIS BISNIS DANA* 🧾`,
      `┗━━━━━━━━━━━━━━━━━━━━━┛`,
      ``,
      `💰 ꜱᴀʟᴅᴏ ᴀɴᴅᴀ: *Rp ${currentSaldo.toLocaleString('id-ID')}* (ʙᴀʏᴀʀ ʟᴀɴɢꜱᴜɴɢ Qʀɪꜱ)`,
      `📦 ʟᴀʏᴀɴᴀɴ: *${vpnType.toUpperCase()}* (${actionLabel})`,
      `🌐 ꜱᴇʀᴠᴇʀ: *${server.nama_server}*`,
      `👤 ᴜꜱᴇʀɴᴀᴍᴇ: \`${vpnUsername}\``,
      `⏳ ᴍᴀꜱᴀ ᴀᴋᴛɪꜰ: *${exp} ʜᴀʀɪ*`,
      ``,
      `🏷️ ʜᴀʀɢᴀ ᴠᴘɴ: *Rp ${totalHarga.toLocaleString('id-ID')}*`,
      `💵 ᴛᴏᴛᴀʟ ᴛʀᴀɴꜱꜰᴇʀ: *Rp ${payAmount.toLocaleString('id-ID')}*`,
      `⚠️ ᴛʀᴀɴꜱꜰᴇʀ *ʜᴀʀᴜꜱ ꜱᴇꜱᴜᴀɪ ɴᴏᴍɪɴᴀʟ* (ᴛᴇʀᴍᴀꜱᴜᴋ 3 ᴅɪɢɪᴛ ᴜɴɪᴋ)`,
      `⏳ ʙᴀᴛᴀꜱ ᴡᴀᴋᴛᴜ: *10 ᴍᴇɴɪᴛ*`,
      ``,
      `✅ ᴀᴋᴜɴ ᴏᴛᴏᴍᴀᴛɪꜱ ᴅɪʙᴜᴀᴛ ꜱᴇᴛᴇʟᴀʜ ᴘᴇᴍʙᴀʏᴀʀᴀɴ ᴅɪᴛᴇʀɪᴍᴀ.`,
      `📌 ᴊɪᴋᴀ ꜱᴜᴅᴀʜ ʙᴀʏᴀʀ, ᴋʟɪᴋ ᴛᴏᴍʙᴏʟ *ꜱᴜᴅᴀʜ ʙᴀʏᴀʀ* ᴅɪ ʙᴀᴡᴀʜ ᴜɴᴛᴜᴋ ᴋᴏɴꜰɪʀᴍᴀꜱɪ.`,
      ``,
      `┏━━━━━━━━━━━━━━━━━━━━━┓`,
      `    🌐 ᴅɪᴋᴇʟᴏʟᴀ ᴏʟᴇʜ *${NAMA_STORE}*`,
      `┗━━━━━━━━━━━━━━━━━━━━━┛`,
    ].join('\n');

    const qrMessage = await ctx.replyWithPhoto(
      { source: qrBuffer },
      {
        caption,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ Sudah Bayar (Konfirmasi Manual)', callback_data: `confirm_manual_vpn_${uniqueCode}` }],
            [{ text: '❌ Batal Pesanan', callback_data: `batal_vpn_qris_${uniqueCode}` }],
          ],
        },
      }
    );

    const orderData = {
      uniqueCode,
      userId,
      username,
      serverId,
      vpnType,
      actionType,
      vpnUsername,
      vpnPassword: vpnPassword || '',
      exp,
      baseAmount: totalHarga,
      payAmount,
      timestamp: Date.now(),
      status: 'pending',
      qrMessageId: qrMessage.message_id,
    };

    global.pendingVpnOrders[uniqueCode] = orderData;

    db.run(
      `INSERT INTO pending_vpn_orders (
        unique_code, user_id, username, server_id, vpn_type, action_type,
        vpn_username, vpn_password, exp, base_amount, pay_amount, timestamp, status, qr_message_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uniqueCode, userId, username, serverId, vpnType, actionType,
        vpnUsername, vpnPassword || '', exp, totalHarga, payAmount, Date.now(), 'pending', qrMessage.message_id,
      ]
    );
  } catch (err) {
    logger.error('❌ Gagal membuat QRIS Bisnis DANA untuk checkout VPN:', err.message);
    await ctx.reply(`❌ *Gagal membuat QRIS pembayaran:* ${err.message}`, { parse_mode: 'Markdown' });
  }
}

function registerVpnService(bot) {
  registerUserAccounts(bot);
  // ========== GANTI PROTOKOL (SWITCH PROTOCOL - LANGSUNG LIST AKUN PAID USER) ==========
  bot.action('service_switch_proto', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const userId = ctx.from.id;
    const now = Math.floor(Date.now() / 1000);

    db.all(
      `SELECT u.id, u.username, u.protocol, u.server_id, u.expired_at, s.nama_server
       FROM user_vpn_accounts u
       LEFT JOIN Server s ON s.id = u.server_id
       WHERE u.user_id = ?
         AND u.is_trial = 0
         AND LOWER(u.username) NOT LIKE 'trial%'
         AND u.expired_at > ?
       ORDER BY u.id DESC`,
      [userId, now],
      async (err, rows) => {
        if (err) {
          return ctx.reply('❌ *Gagal memuat daftar akun Anda.*', { parse_mode: 'Markdown' });
        }
        if (!rows || rows.length === 0) {
          const emptyMsg =
            '🔄 *GANTI PROTOKOL AKUN*\n\n' +
            '⚠️ _Anda belum memiliki akun VPN berbayar (Paid) yang aktif._\n' +
            '_(Catatan: Akun Trial tidak dapat mengganti protokol.)_';
          const kb = [
            [{ text: '✏️ Buat Akun Baru', callback_data: 'service_create' }],
            [{ text: '🔙 Menu Utama', callback_data: 'send_main_menu' }],
          ];
          try {
            return await ctx.editMessageText(emptyMsg, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
          } catch (e) {
            return await ctx.reply(emptyMsg, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
          }
        }

        let txt =
          '🔄 *GANTI PROTOKOL AKUN*\n' +
          '_Sisa masa aktif, sisa kuota & username tetap dipertahankan._\n\n' +
          'Pilih akun VPN Anda yang ingin diganti protokolnya:\n\n';
        const kb = [];
        rows.forEach((r, idx) => {
          const expStr = new Date(Number(r.expired_at) * 1000).toLocaleDateString('id-ID');
          txt += `${idx + 1}. \`${r.username}\` • *${r.protocol.toUpperCase()}*\n   └ 🖥️ ${r.nama_server || 'Server #' + r.server_id} | ⏳ s/d ${expStr}\n`;
          kb.push([
            {
              text: `🔄 ${r.username} (${r.protocol.toUpperCase()} • ${r.nama_server || 'Srv #' + r.server_id})`,
              callback_data: `myacc_switch_${r.id}`,
            },
          ]);
        });
        kb.push([{ text: '🔙 Menu Utama', callback_data: 'send_main_menu' }]);

        try {
          await ctx.editMessageText(txt, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        } catch (e) {
          await ctx.reply(txt, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } });
        }
      }
    );
  });

  bot.action(/^switch_srv_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const serverId = ctx.match[1];
    userState[ctx.from.id] = { step: 'switch_from', serverId };
    const kb = [
      [{ text: 'SSH', callback_data: 'switch_from_ssh' }, { text: 'NoobzVPN', callback_data: 'switch_from_noobz' }],
      [{ text: 'VMess', callback_data: 'switch_from_vmess' }, { text: 'VLESS', callback_data: 'switch_from_vless' }],
      [{ text: 'Trojan', callback_data: 'switch_from_trojan' }],
      [{ text: '🔙 Kembali', callback_data: 'service_switch_proto' }],
    ];
    await ctx.editMessageText('📤 Pilih *Protokol Asal* akun Anda saat ini:', {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: kb },
    });
  });

  bot.action(/^switch_from_(ssh|vmess|vless|trojan|noobz)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const userId = ctx.from.id;
    const state = userState[userId];
    if (!state || !state.serverId) {
      return ctx.reply('⚠️ *Sesi berakhir. Silakan ulangi dari menu Ganti Protokol.*', { parse_mode: 'Markdown' });
    }
    const fromProto = ctx.match[1];
    state.fromProto = fromProto;
    state.step = 'switch_to';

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
    kb.push([{ text: '🔙 Kembali', callback_data: `switch_srv_${state.serverId}` }]);

    await ctx.editMessageText(
      `📥 Protokol Asal: *${fromProto.toUpperCase()}*\nPilih *Protokol Tujuan* yang diinginkan:`,
      { parse_mode: 'Markdown', reply_markup: { inline_keyboard: kb } }
    );
  });

  bot.action(/^switch_to_(ssh|vmess|vless|trojan|noobz)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const userId = ctx.from.id;
    const state = userState[userId];
    if (!state || !state.serverId || !state.fromProto) {
      return ctx.reply('⚠️ *Sesi berakhir. Silakan ulangi dari menu Ganti Protokol.*', { parse_mode: 'Markdown' });
    }
    state.toProto = ctx.match[1];

    if (state.presetUsername) {
      const check = await verifyAccountOwnership({
        userId,
        serverId: state.serverId,
        protocol: state.fromProto,
        username: state.presetUsername,
        requirePaid: true,
      });
      if (!check.ok) {
        delete userState[userId];
        return ctx.reply(check.reason, { parse_mode: 'Markdown' });
      }
      state.username = state.presetUsername;
      if (state.toProto === 'ssh' || state.toProto === 'noobz') {
        state.step = 'switch_password';
        return ctx.reply(
          `🔑 *Masukkan password baru untuk akun ${state.toProto.toUpperCase()}:*\n_(3-32 karakter huruf/angka tanpa spasi)_`,
          { parse_mode: 'Markdown' }
        );
      }
      const loadingState = await showLoading(ctx);
      let outMsg;
      try {
        outMsg = await switchProtocol({
          username: state.username,
          password: '',
          fromProto: state.fromProto,
          toProto: state.toProto,
          serverId: state.serverId,
        });
        if (typeof outMsg === 'string' && outMsg.includes('GANTI PROTOKOL BERHASIL')) {
          updateSwitchedVpnAccount({
            userId,
            serverId: state.serverId,
            fromProto: state.fromProto,
            toProto: state.toProto,
            username: state.username,
            newPassword: '',
          });
        }
        if (typeof outMsg === 'string' && outMsg.includes('GANTI PROTOKOL BERHASIL')) {
          updateSwitchedVpnAccount({
            userId,
            serverId: state.serverId,
            fromProto: state.fromProto,
            toProto: state.toProto,
            username: state.username,
            newPassword: '',
          });
        }
      } finally {
        clearInterval(loadingState.intervalId);
        try { await ctx.telegram.deleteMessage(ctx.chat.id, loadingState.messageId); } catch (e) {}
        delete userState[userId];
      }
      return ctx.reply(outMsg, { parse_mode: 'Markdown' });
    }

    state.step = 'switch_username';
    await ctx.reply(
      `🔄 Migrasi *${state.fromProto.toUpperCase()} ➡️ ${state.toProto.toUpperCase()}*\n\n👤 *Masukkan username akun Anda yang akan dipindahkan:*`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.action('service_create', async (ctx) => handleServiceAction(ctx, 'create'));
  bot.action('service_trial', async (ctx) => handleServiceAction(ctx, 'trial'));
  bot.action('service_renew', async (ctx) => handleServiceAction(ctx, 'renew'));

  const protocols = ['ssh', 'vmess', 'vless', 'trojan', 'noobz'];
  for (const proto of protocols) {
    bot.action(`trial_${proto}`, async (ctx) => startSelectServer(ctx, 'trial', proto));
    bot.action(`create_${proto}`, async (ctx) => startSelectServer(ctx, 'create', proto));
    bot.action(`renew_${proto}`, async (ctx) => startSelectServer(ctx, 'renew', proto));
  }

  bot.action(/navigate_(\w+)_(\w+)_(\d+)/, async (ctx) => {
    const [, action, type, page] = ctx.match;
    await startSelectServer(ctx, action, type, parseInt(page, 10));
  });

  // Tombol user: Sudah Bayar -> kirim notifikasi konfirmasi manual ke Admin
  bot.action(/^confirm_manual_vpn_(.+)$/, async (ctx) => {
    const uniqueCode = ctx.match[1];
    const order = global.pendingVpnOrders?.[uniqueCode];
    if (!order || order.status !== 'pending') {
      return ctx.answerCbQuery('Pesanan ini sudah diproses atau tidak aktif.', { show_alert: true });
    }

    await ctx.answerCbQuery('Konfirmasi dikirim ke Admin!');
    await ctx.reply(
      '📨 *Konfirmasi pembayaran manual telah dikirim ke Admin.*\n⏳ Mohon tunggu sebentar, atau sistem akan memproses otomatis begitu mutasi DANA Bisnis masuk.',
      { parse_mode: 'Markdown' }
    );

    const adminMsg =
      `🔔 *KONFIRMASI PEMBAYARAN MANUAL QRIS DANA*\n\n` +
      `👤 Pembeli: \`@${order.username}\` (\`${order.userId}\`)\n` +
      `📦 Produk: *${order.vpnType.toUpperCase()}* (${order.actionType})\n` +
      `🙍 Username VPN: \`${order.vpnUsername}\`\n` +
      `⏳ Durasi: *${order.exp} Hari*\n` +
      `💵 Nominal Transfer: *Rp ${order.payAmount.toLocaleString('id-ID')}*\n` +
      `🔖 Kode: \`${uniqueCode}\`\n\n` +
      `Silakan cek aplikasi *DANA Bisnis* Anda. Jika dana sudah masuk, klik tombol *Approve* di bawah:`;

    for (const admId of adminIds) {
      bot.telegram.sendMessage(admId, adminMsg, {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ Approve & Proses Akun', callback_data: `admin_approve_vpn_${uniqueCode}` }],
            [{ text: '❌ Tolak Pembayaran', callback_data: `admin_reject_vpn_${uniqueCode}` }],
          ],
        },
      }).catch(() => {});
    }
  });

  // Tombol Admin: Approve pembayaran manual QRIS VPN
  bot.action(/^admin_approve_vpn_(.+)$/, async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) {
      return ctx.answerCbQuery('❌ Hanya admin yang dapat menyetujui.', { show_alert: true });
    }
    const uniqueCode = ctx.match[1];
    const order = global.pendingVpnOrders?.[uniqueCode];
    if (!order || order.status !== 'pending') {
      return ctx.answerCbQuery('Pesanan sudah diproses atau kedaluwarsa.', { show_alert: true });
    }

    await ctx.answerCbQuery('Memproses akun pembeli...');
    try {
      await ctx.editMessageText(
        `✅ *DISETUJUI OLEH ADMIN*\nKode: \`${uniqueCode}\`\nPembeli: \`${order.userId}\` — Rp ${order.payAmount.toLocaleString('id-ID')}`,
        { parse_mode: 'Markdown' }
      );
    } catch (e) {}

    await fulfillDirectVpnQrisOrder(bot, uniqueCode, 'QRIS Bisnis DANA (Manual Admin)');
  });

  // Tombol Admin: Tolak pembayaran manual QRIS VPN
  bot.action(/^admin_reject_vpn_(.+)$/, async (ctx) => {
    if (!adminIds.includes(ctx.from.id)) {
      return ctx.answerCbQuery('❌ Hanya admin yang dapat menolak.', { show_alert: true });
    }
    const uniqueCode = ctx.match[1];
    const order = global.pendingVpnOrders?.[uniqueCode];
    if (!order || order.status !== 'pending') {
      return ctx.answerCbQuery('Pesanan sudah tidak aktif.', { show_alert: true });
    }

    await ctx.answerCbQuery('Pesanan ditolak.');
    if (order.qrMessageId) {
      try { await bot.telegram.deleteMessage(order.userId, order.qrMessageId); } catch (e) {}
    }

    delete global.pendingVpnOrders[uniqueCode];
    db.run('DELETE FROM pending_vpn_orders WHERE unique_code = ?', [uniqueCode]);

    try {
      await ctx.editMessageText(`❌ *DITOLAK OLEH ADMIN*\nKode: \`${uniqueCode}\``, { parse_mode: 'Markdown' });
    } catch (e) {}

    await bot.telegram.sendMessage(
      order.userId,
      '❌ *Pembayaran QRIS Anda ditolak oleh Admin* karena mutasi dana belum ditemukan. Silakan hubungi admin jika sudah melakukan transfer.',
      { parse_mode: 'Markdown' }
    ).catch(() => {});
  });

  // Tombol User: Batal pesanan QRIS VPN
  bot.action(/^batal_vpn_qris_(.+)$/, async (ctx) => {
    const uniqueCode = ctx.match[1];
    const order = global.pendingVpnOrders?.[uniqueCode];
    if (!order) {
      return ctx.answerCbQuery('Pesanan sudah tidak aktif.', { show_alert: true });
    }

    if (order.qrMessageId) {
      try { await bot.telegram.deleteMessage(order.userId, order.qrMessageId); } catch (e) {}
    }
    delete global.pendingVpnOrders[uniqueCode];
    db.run('DELETE FROM pending_vpn_orders WHERE unique_code = ?', [uniqueCode]);

    await ctx.answerCbQuery('Pesanan dibatalkan.');
    await ctx.reply('❌ *Pesanan VPN QRIS telah dibatalkan.*', {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '🔙 Menu Utama', callback_data: 'send_main_menu' }]] },
    });
  });

  bot.action(/^(create|renew|trial)_username_(vmess|vless|trojan|ssh|noobz)_(.+)$/, async (ctx) => {
    await ctx.telegram.answerCbQuery(ctx.callbackQuery.id);
    const [, action, type, serverId] = ctx.match || [];
    if (!action || !type || !serverId) {
      return ctx.reply('❌ *Perintah tidak dikenali.*', { parse_mode: 'Markdown' });
    }

    const userId = ctx.from.id;

    if (action === 'trial') {
      const today = new Date().toISOString().split('T')[0];
      if (adminIds.includes(userId)) {
        return await handleTrial(ctx, type, serverId);
      }

      db.get('SELECT batas_create_akun, total_create_akun FROM Server WHERE id = ?', [serverId], (err, server) => {
        if (err || !server) {
          return ctx.reply('❌ *Server tidak ditemukan.*', { parse_mode: 'Markdown' });
        }
        if (server.total_create_akun >= server.batas_create_akun) {
          return ctx.reply('❌ *Server penuh. Trial tidak dapat dibuat di server ini.*', { parse_mode: 'Markdown' });
        }

        db.get('SELECT count FROM TrialLog WHERE user_id = ? AND date = ?', [userId, today], (errLog, row) => {
          if (errLog) {
            return ctx.reply('❌ *Terjadi kesalahan saat memproses trial.*', { parse_mode: 'Markdown' });
          }
          const trialCount = row?.count || 0;

          db.get('SELECT * FROM unlimited_trial_users WHERE user_id = ?', [userId], async (errUnlim, result) => {
            if (errUnlim) {
              return ctx.reply('❌ Terjadi kesalahan saat memeriksa hak trial.', { parse_mode: 'Markdown' });
            }
            const isUnlimited = result != null;
            if (!isUnlimited) {
              const uiCfg = await new Promise((resolve) => {
                db.get('SELECT trial_min_saldo, trial_limit_member, trial_limit_reseller FROM ui_config WHERE id = 1', (eCfg, rCfg) => {
                  resolve({
                    minSaldo: Number(rCfg?.trial_min_saldo || 0),
                    limitMember: rCfg?.trial_limit_member != null ? Number(rCfg.trial_limit_member) : 3,
                    limitReseller: rCfg?.trial_limit_reseller != null ? Number(rCfg.trial_limit_reseller) : 10,
                  });
                });
              });
              const uRow = await new Promise((resolve) => {
                db.get('SELECT saldo, role FROM users WHERE user_id = ?', [userId], (eUsr, rUsr) => {
                  resolve({ saldo: Number(rUsr?.saldo || 0), role: rUsr?.role || 'member' });
                });
              });
              if (uiCfg.minSaldo > 0 && uRow.saldo < uiCfg.minSaldo) {
                return ctx.reply(
                  '\u26A0\uFE0F *Saldo Tidak Mencukupi untuk Trial!*\n\n' +
                  'Minimal saldo trial: *Rp ' + uiCfg.minSaldo.toLocaleString('id-ID') + '*\n' +
                  'Saldo Anda saat ini: *Rp ' + uRow.saldo.toLocaleString('id-ID') + '*\n\n' +
                  'Silakan isi saldo terlebih dahulu.',
                  {
                    parse_mode: 'Markdown',
                    reply_markup: { inline_keyboard: [[{ text: '\uD83D\uDCB3 Top Up Saldo', callback_data: 'menu_topup' }]] },
                  }
                );
              }
              const maxTrial = uRow.role === 'reseller' ? uiCfg.limitReseller : uiCfg.limitMember;
              if (trialCount >= maxTrial) {
                return ctx.reply(
                  '\u26A0\uFE0F *Batas Trial Harian Tercapai!*\n\n' +
                  'Role Anda: *' + uRow.role.toUpperCase() + '*\n' +
                  'Batas maksimal: *' + maxTrial + 'x / hari*\n\n' +
                  'Silakan order akun reguler atau coba lagi besok \uD83D\uDE4F',
                  { parse_mode: 'Markdown' }
                );
              }
            }

            await handleTrial(ctx, type, serverId);

            if (!isUnlimited) {
              const newCount = trialCount + 1;
              db.run(`
                INSERT INTO TrialLog (user_id, date, count)
                VALUES (?, ?, ?)
                ON CONFLICT(user_id, date) DO UPDATE SET count = ?
              `, [userId, today, newCount, newCount]);
            }
          });
        });
      });
    } else {
      userState[userId] = { step: `username_${action}_${type}`, serverId, type, action };

      db.get('SELECT batas_create_akun, total_create_akun FROM Server WHERE id = ?', [serverId], async (err, server) => {
        if (err || !server) {
          return ctx.reply('❌ *Server tidak ditemukan.*', { parse_mode: 'Markdown' });
        }
        if (server.total_create_akun >= server.batas_create_akun) {
          return ctx.reply('❌ *Server penuh. Tidak dapat membuat akun baru di server ini.*', { parse_mode: 'Markdown' });
        }
        await ctx.reply('👤 *Masukkan username:*', { parse_mode: 'Markdown' });
      });
    }
  });


function promptPilihPaketDurasi(ctx, state) {
  db.get('SELECT nama_server, harga, harga_mingguan, harga_bulanan FROM Server WHERE id = ?', [state.serverId], async (err, srv) => {
    const hDay = srv ? Number(srv.harga || 0) : 0;
    const hWeek = srv && Number(srv.harga_mingguan) > 0 ? Number(srv.harga_mingguan) : hDay * 7;
    const hMonth = srv && Number(srv.harga_bulanan) > 0 ? Number(srv.harga_bulanan) : hDay * 30;
    state.step = `select_durasi_${state.action}_${state.type}`;
    await ctx.reply(
      `⏳ *Pilih Paket Masa Aktif* (${srv ? srv.nama_server : ''})\n\n` +
      `📅 *Harian:* Rp ${hDay.toLocaleString('id-ID')}/hari _(1-6 hari, input 7 = otomatis Mingguan)_\n` +
      `📆 *Mingguan:* Rp ${hWeek.toLocaleString('id-ID')}/minggu _(1-4 minggu, input 5 = otomatis 1 Bulan)_\n` +
      `🗓️ *Bulanan:* Rp ${hMonth.toLocaleString('id-ID')}/bulan _(1-3 bulan)_`,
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
  });
}


  bot.action(/durasi_mode_(harian|mingguan|bulanan)/, async (ctx) => {
    await ctx.answerCbQuery();
    const userId = ctx.from.id;
    const state = userState[userId];
    if (!state || !state.serverId) {
      return ctx.reply('⚠️ *Sesi pembelian berakhir. Silahkan ulangi dari menu utama.*', { parse_mode: 'Markdown' });
    }
    const mode = ctx.match[1];
    state.durasiMode = mode;
    state.step = `exp_${state.action}_${state.type}`;
    const promptMap = {
      harian: '📅 *Mode Harian*\nMasukkan jumlah hari (*1 - 6* hari).\n_Catatan: Jika input *7*, otomatis aktif paket Mingguan (7 hari)._',
      mingguan: '📆 *Mode Mingguan*\nMasukkan jumlah minggu (*1 - 4* minggu).\n_Catatan: Jika input *5*, otomatis aktif paket 1 Bulan (30 hari)._',
      bulanan: '🗓️ *Mode Bulanan*\nMasukkan jumlah bulan (*1 - 3* bulan).',
    };
    await ctx.reply(promptMap[mode], { parse_mode: 'Markdown' });
  });

  bot.on('text', async (ctx, next) => {
    const userId = ctx.from.id;
    const teks = ctx.message?.text?.trim();
    const state = userState[userId];

    if (!teks || teks.startsWith('/') || !state || !state.step) {
      return next();
    }

    if (state.step === 'switch_username') {
      if (teks.length < 3 || teks.length > 32 || /[^a-zA-Z0-9_]/.test(teks)) {
        return ctx.reply('❌ *Username tidak valid. Gunakan huruf, angka, atau underscore (3-32 karakter).*', { parse_mode: 'Markdown' });
      }
      const checkOwn = await verifyAccountOwnership({
        userId,
        serverId: state.serverId,
        protocol: state.fromProto,
        username: teks,
        requirePaid: true,
      });
      if (!checkOwn.ok) {
        delete userState[userId];
        return ctx.reply(checkOwn.reason, { parse_mode: 'Markdown' });
      }
      state.username = teks;
      if (state.toProto === 'ssh' || state.toProto === 'noobz') {
        state.step = 'switch_password';
        return ctx.reply(
          `🔑 *Masukkan password baru untuk akun ${state.toProto.toUpperCase()}:*\n_(Hanya huruf dan angka tanpa spasi)_`,
          { parse_mode: 'Markdown' }
        );
      }
      const loadingState = await showLoading(ctx);
      let outMsg;
      try {
        outMsg = await switchProtocol({
          username: state.username,
          password: '',
          fromProto: state.fromProto,
          toProto: state.toProto,
          serverId: state.serverId,
        });
      } finally {
        clearInterval(loadingState.intervalId);
        try { await ctx.telegram.deleteMessage(ctx.chat.id, loadingState.messageId); } catch (e) {}
        delete userState[userId];
      }
      return ctx.reply(outMsg, { parse_mode: 'Markdown' });
    }

    if (state.step === 'switch_password') {
      if (/[^a-zA-Z0-9]/.test(teks) || teks.length < 3 || teks.length > 32) {
        return ctx.reply('❌ *Password tidak valid. Gunakan 3-32 karakter huruf/angka tanpa spasi.*', { parse_mode: 'Markdown' });
      }
      const loadingState = await showLoading(ctx);
      let outMsg;
      try {
        outMsg = await switchProtocol({
          username: state.username,
          password: teks,
          fromProto: state.fromProto,
          toProto: state.toProto,
          serverId: state.serverId,
        });
        if (typeof outMsg === 'string' && outMsg.includes('GANTI PROTOKOL BERHASIL')) {
          updateSwitchedVpnAccount({
            userId,
            serverId: state.serverId,
            fromProto: state.fromProto,
            toProto: state.toProto,
            username: state.username,
            newPassword: teks,
          });
        }
      } finally {
        clearInterval(loadingState.intervalId);
        try { await ctx.telegram.deleteMessage(ctx.chat.id, loadingState.messageId); } catch (e) {}
        delete userState[userId];
      }
      return ctx.reply(outMsg, { parse_mode: 'Markdown' });
    }

    if (state.step.startsWith('username_')) {
      state.username = teks;
      if (state.username.length < 3 || state.username.length > 20) {
        return ctx.reply('❌ *Username harus terdiri dari 3 hingga 20 karakter.*', { parse_mode: 'Markdown' });
      }
      if (/[^a-zA-Z0-9]/.test(state.username)) {
        return ctx.reply('❌ *Username tidak boleh mengandung karakter khusus atau spasi.*', { parse_mode: 'Markdown' });
      }
      if (state.action === 'renew') {
        const ownRenew = await verifyAccountOwnership({
          userId,
          serverId: state.serverId,
          protocol: state.type,
          username: state.username,
          requirePaid: true,
        });
        if (!ownRenew.ok) {
          delete userState[userId];
          return ctx.reply(ownRenew.reason, { parse_mode: 'Markdown' });
        }
      }

      if (state.action === 'create' && (state.type === 'ssh' || state.type === 'noobz')) {
        state.step = `password_${state.action}_${state.type}`;
        await ctx.reply('🔑 *Masukkan password:*', { parse_mode: 'Markdown' });
      } else {
        promptPilihPaketDurasi(ctx, state);
      }
      return;
    }

    if (state.step.startsWith('password_')) {
      state.password = teks;
      if (/[^a-zA-Z0-9]/.test(state.password)) {
        return ctx.reply('❌ *Password tidak boleh mengandung karakter khusus atau spasi.*', { parse_mode: 'Markdown' });
      }
      promptPilihPaketDurasi(ctx, state);
      return;
    }

    if (state.step.startsWith('exp_')) {
      const normTeks = teks.trim().toLowerCase();
      if (!/^\d+$/.test(normTeks)) {
        return ctx.reply('❌ *Input tidak valid. Masukkan angka sesuai paket yang dipilih.*', { parse_mode: 'Markdown' });
      }
      const angka = parseInt(normTeks, 10);
      if (isNaN(angka) || angka <= 0) {
        return ctx.reply('❌ *Jumlah harus lebih dari 0.*', { parse_mode: 'Markdown' });
      }

      const mode = state.durasiMode || 'harian';
      let exp = 0;
      let paketAktif = mode;
      let jumlahUnit = angka;
      let infoKonversi = '';

      if (mode === 'harian') {
        if (angka === 7) {
          paketAktif = 'mingguan';
          jumlahUnit = 1;
          exp = 7;
          infoKonversi = 'ℹ️ _Input 7 hari otomatis dialihkan ke paket Mingguan (7 hari)._\n';
        } else if (angka >= 1 && angka <= 6) {
          paketAktif = 'harian';
          jumlahUnit = angka;
          exp = angka;
        } else {
          return ctx.reply('❌ *Batas Harian maksimal 6 hari* (atau input *7* untuk otomatis Mingguan).', { parse_mode: 'Markdown' });
        }
      } else if (mode === 'mingguan') {
        if (angka === 5) {
          paketAktif = 'bulanan';
          jumlahUnit = 1;
          exp = 30;
          infoKonversi = 'ℹ️ _Input 5 minggu otomatis dialihkan ke paket 1 Bulan (30 hari)._\n';
        } else if (angka >= 1 && angka <= 4) {
          paketAktif = 'mingguan';
          jumlahUnit = angka;
          exp = angka * 7;
        } else {
          return ctx.reply('❌ *Batas Mingguan maksimal 4 minggu* (atau input *5* untuk otomatis 1 Bulan).', { parse_mode: 'Markdown' });
        }
      } else if (mode === 'bulanan') {
        if (angka >= 1 && angka <= 3) {
          paketAktif = 'bulanan';
          jumlahUnit = angka;
          exp = angka * 30;
        } else {
          return ctx.reply('❌ *Batas Bulanan maksimal 3 bulan (90 hari).*', { parse_mode: 'Markdown' });
        }
      }

      state.exp = exp;
      state.paketAktif = paketAktif;
      state.jumlahUnit = jumlahUnit;
      state.infoKonversi = infoKonversi;
      db.get('SELECT quota, iplimit, harga, harga_mingguan, harga_bulanan, nama_server, domain FROM Server WHERE id = ?', [state.serverId], async (err, server) => {
        if (err || !server) {
          delete userState[userId];
          return ctx.reply('❌ *Server tidak ditemukan.*', { parse_mode: 'Markdown' });
        }

        let totalHarga = server.harga * state.exp;
        if (state.paketAktif === 'mingguan') {
          const unitWeek = Number(server.harga_mingguan) > 0 ? Number(server.harga_mingguan) : server.harga * 7;
          totalHarga = unitWeek * (state.jumlahUnit || 1);
        } else if (state.paketAktif === 'bulanan') {
          const unitMonth = Number(server.harga_bulanan) > 0 ? Number(server.harga_bulanan) : server.harga * 30;
          totalHarga = unitMonth * (state.jumlahUnit || 1);
        }

        const userRole = await new Promise((resolve) => {
          db.get('SELECT role FROM users WHERE user_id = ?', [userId], (errRole, row) => {
            resolve(row ? row.role : 'member');
          });
        });

        if (userRole === 'reseller') {
          const resellerDiscount = await new Promise((resolve) => {
            db.get('SELECT discount_percent FROM reseller_config WHERE id = 1', (errDisc, row) => {
              resolve(!errDisc && row ? row.discount_percent : 0);
            });
          });
          totalHarga = Math.floor(totalHarga * (100 - resellerDiscount) / 100);
        }

        db.get('SELECT saldo FROM users WHERE user_id = ?', [userId], async (errUser, user) => {
          const currentSaldo = (!errUser && user) ? (user.saldo || 0) : 0;

          // Jika saldo 0 atau kurang dari totalHarga -> munculkan QRIS Bisnis DANA sesuai tagihan VPN
          if (currentSaldo <= 0 || currentSaldo < totalHarga) {
            const kurang = Math.max(0, totalHarga - currentSaldo);
            delete userState[userId];
            return ctx.reply(
              '\u26A0\uFE0F *Saldo Tidak Mencukupi!*\n\n' +
              '\uD83D\uDCB0 Saldo Anda: *Rp ' + currentSaldo.toLocaleString('id-ID') + '*\n' +
              '\uD83C\uDFF7\uFE0F Harga Layanan: *Rp ' + totalHarga.toLocaleString('id-ID') + '*\n' +
              '\uD83D\uDCC9 Kekurangan: *Rp ' + kurang.toLocaleString('id-ID') + '*\n\n' +
              'Silakan lakukan Top Up saldo terlebih dahulu.',
              {
                parse_mode: 'Markdown',
                reply_markup: {
                  inline_keyboard: [
                    [{ text: '\uD83D\uDCB3 Top Up Saldo', callback_data: 'menu_topup' }],
                    [{ text: '\uD83D\uDD19 Menu Utama', callback_data: 'send_main_menu' }],
                  ],
                },
              }
            );
          }

          // Jika saldo mencukupi -> potong saldo & buat akun langsung
          const loadingState = await showLoading(ctx);
          let res;
          try {
            res = await executeVpnProvisioning(bot, {
              userId,
              username: ctx.from.username,
              serverId: state.serverId,
              vpnType: state.type,
              actionType: state.action,
              vpnUsername: state.username,
              vpnPassword: state.password || '',
              exp,
              totalHarga,
              deductBalance: true,
              paymentMethodLabel: 'Saldo',
            });
          } finally {
            clearInterval(loadingState.intervalId);
            try {
              await ctx.telegram.deleteMessage(ctx.chat.id, loadingState.messageId);
            } catch (e) {}
          }

          await ctx.reply(res.message, { parse_mode: 'Markdown' });
          delete userState[userId];
        });
      });
      return;
    }

    return next();
  });
}

module.exports = {
  registerVpnService,
  handleServiceAction,
  fulfillDirectVpnQrisOrder,
};
