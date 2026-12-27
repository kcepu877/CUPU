const { db, logger, adminIds, userState } = require('./config');
function updateServerField(serverId, value, query) {
  return new Promise((resolve, reject) => {
    db.run(query, [value, serverId], function (err) {
      if (err) return reject(err);
      resolve();
    });
  });
}

async function handleEditField(ctx, userStateData, data, field, fieldName, query) {
  await ctx.reply(`✏️ Silahkan kirim ${fieldName} baru langsung lewat pesan teks.`, { parse_mode: 'Markdown' });
}
async function handleEditHarga(ctx, userStateData, data) {
  await ctx.reply('💰 Silahkan kirim nominal harga baru langsung lewat pesan teks.', { parse_mode: 'Markdown' });
}
const handleEditBatasCreateAkun = (ctx, st, d) => handleEditField(ctx, st, d, 'batasCreateAkun', 'batas create akun', 'UPDATE Server SET batas_create_akun = ? WHERE id = ?');
const handleEditTotalCreateAkun = (ctx, st, d) => handleEditField(ctx, st, d, 'totalCreateAkun', 'total create akun', 'UPDATE Server SET total_create_akun = ? WHERE id = ?');
const handleEditiplimit = (ctx, st, d) => handleEditField(ctx, st, d, 'iplimit', 'limit IP', 'UPDATE Server SET iplimit = ? WHERE id = ?');
const handleEditQuota = (ctx, st, d) => handleEditField(ctx, st, d, 'quota', 'quota', 'UPDATE Server SET quota = ? WHERE id = ?');
const handleEditAuth = (ctx, st, d) => handleEditField(ctx, st, d, 'auth', 'auth', 'UPDATE Server SET auth = ? WHERE id = ?');
const handleEditDomain = (ctx, st, d) => handleEditField(ctx, st, d, 'domain', 'domain', 'UPDATE Server SET domain = ? WHERE id = ?');
const handleEditNama = (ctx, st, d) => handleEditField(ctx, st, d, 'name', 'nama server', 'UPDATE Server SET nama_server = ? WHERE id = ?');

async function promptSelectServerForEdit(ctx, title, prefix) {
  await ctx.answerCbQuery();
  const servers = await new Promise((resolve, reject) => {
    db.all('SELECT id, nama_server FROM Server', [], (err, rows) => (err ? reject(err) : resolve(rows)));
  });

  if (servers.length === 0) {
    return ctx.reply('⚠️ *PERHATIAN! Tidak ada server yang tersedia untuk diedit.*', { parse_mode: 'Markdown' });
  }

  const buttons = servers.map(s => ({ text: s.nama_server, callback_data: `${prefix}_${s.id}` }));
  const inlineKeyboard = [];
  for (let i = 0; i < buttons.length; i += 2) {
    inlineKeyboard.push(buttons.slice(i, i + 2));
  }

  await ctx.reply(title, {
    reply_markup: { inline_keyboard: inlineKeyboard },
    parse_mode: 'Markdown',
  });
}

function registerAdminServer(bot) {
  // === COMMANDS SERVER ===
  bot.command('addserver', async (ctx) => {
    if (!adminIds.includes(ctx.message.from.id)) {
      return ctx.reply('⚠️ Anda tidak memiliki izin untuk menggunakan perintah ini.', { parse_mode: 'Markdown' });
    }
    const args = ctx.message.text.trim().split(/\s+/);
    if (args.length < 8 || args.length > 10) {
      return ctx.reply(
        '⚠️ Format salah. Gunakan:\n' +
        '• `/addserver <domain> <auth> <harga_hari> <nama_server> <quota> <iplimit> <batas_create_account>`\n' +
        '• `/addserver <domain> <auth> <harga_hari> <nama_server> <quota> <iplimit> <batas_create_account> <harga_minggu> <harga_bulan>`',
        { parse_mode: 'Markdown' }
      );
    }
    const [domain, auth, hargaHariStr, nama_server, quotaStr, iplimitStr, batasStr, mingguStr, bulanStr] = args.slice(1);
    if (![hargaHariStr, quotaStr, iplimitStr, batasStr].every(v => /^\d+$/.test(v))) {
      return ctx.reply('⚠️ `harga_hari`, `quota`, `iplimit`, dan `batas_create_account` harus berupa angka.', { parse_mode: 'Markdown' });
    }
    if (mingguStr !== undefined && !/^\d+$/.test(mingguStr)) {
      return ctx.reply('⚠️ `harga_minggu` harus berupa angka.', { parse_mode: 'Markdown' });
    }
    if (bulanStr !== undefined && !/^\d+$/.test(bulanStr)) {
      return ctx.reply('⚠️ `harga_bulan` harus berupa angka.', { parse_mode: 'Markdown' });
    }
    const hargaHari = parseInt(hargaHariStr, 10);
    if (hargaHari <= 0) {
      return ctx.reply('⚠️ `harga_hari` harus lebih dari 0.', { parse_mode: 'Markdown' });
    }
    const hMingguNum = mingguStr !== undefined ? parseInt(mingguStr, 10) : 0;
    const hBulanNum = bulanStr !== undefined ? parseInt(bulanStr, 10) : 0;
    const dbMingguan = hMingguNum === 0 ? null : hMingguNum;
    const dbBulanan = hBulanNum === 0 ? null : hBulanNum;
    db.run(
      'INSERT INTO Server (domain, auth, harga, harga_mingguan, harga_bulanan, nama_server, quota, iplimit, batas_create_akun, total_create_akun) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
      [domain, auth, hargaHari, dbMingguan, dbBulanan, nama_server, parseInt(quotaStr, 10), parseInt(iplimitStr, 10), parseInt(batasStr, 10)],
      (err) => {
        if (err) return ctx.reply('⚠️ Kesalahan saat menambahkan server.', { parse_mode: 'Markdown' });
        const infoMinggu = dbMingguan === null ? `Rp ${(hargaHari * 7).toLocaleString('id-ID')} _(auto 7x hari)_` : `Rp ${dbMingguan.toLocaleString('id-ID')}`;
        const infoBulan = dbBulanan === null ? `Rp ${(hargaHari * 30).toLocaleString('id-ID')} _(auto 30x hari)_` : `Rp ${dbBulanan.toLocaleString('id-ID')}`;
        ctx.reply(
          `✅ Server \`${nama_server}\` berhasil ditambahkan.\n` +
          `• Harian: *Rp ${hargaHari.toLocaleString('id-ID')}*\n` +
          `• Mingguan: ${infoMinggu}\n` +
          `• Bulanan: ${infoBulan}`,
          { parse_mode: 'Markdown' }
        );
      }
    );
  });



  bot.command('editharga', async (ctx) => {
    if (!adminIds.includes(ctx.message.from.id)) {
      return ctx.reply('⚠️ Anda tidak memiliki izin untuk menggunakan perintah ini.', { parse_mode: 'Markdown' });
    }
    const args = ctx.message.text.trim().split(/\s+/).slice(1);

    let domainFilter = null;
    let hargaStr, mingguStr, bulanStr;

    if (args.length === 3) {
      [hargaStr, mingguStr, bulanStr] = args;
    } else if (args.length === 4) {
      [domainFilter, hargaStr, mingguStr, bulanStr] = args;
    } else {
      return ctx.reply(
        '⚠️ *Format salah!*\n' +
        'Gunakan:\n' +
        '• `/editharga <hari> <minggu> <bulan>`\n' +
        '• `/editharga <domain> <hari> <minggu> <bulan>`\n\n' +
        'Contoh: `/editharga 500 2800 10000`',
        { parse_mode: 'Markdown' }
      );
    }

    if (![hargaStr, mingguStr, bulanStr].every((v) => /^\d+$/.test(v))) {
      return ctx.reply('⚠️ *Harga hari, minggu, dan bulan harus berupa angka bulat!*', { parse_mode: 'Markdown' });
    }

    const hargaHarian = parseInt(hargaStr, 10);
    const hargaMingguan = parseInt(mingguStr, 10);
    const hargaBulanan = parseInt(bulanStr, 10);

    if (hargaHarian <= 0) {
      return ctx.reply('⚠️ *Harga harian harus lebih dari 0!*', { parse_mode: 'Markdown' });
    }

    const dbMingguan = hargaMingguan === 0 ? null : hargaMingguan;
    const dbBulanan = hargaBulanan === 0 ? null : hargaBulanan;

    const applyUpdate = (targetServer) => {
      db.run(
        'UPDATE Server SET harga = ?, harga_mingguan = ?, harga_bulanan = ? WHERE id = ?',
        [hargaHarian, dbMingguan, dbBulanan, targetServer.id],
        function (err) {
          if (err) {
            return ctx.reply('❌ *Gagal mengupdate harga server.*', { parse_mode: 'Markdown' });
          }
          const infoMinggu = dbMingguan === null ? `Rp ${(hargaHarian * 7).toLocaleString('id-ID')} _(auto 7x hari)_` : `Rp ${hargaMingguan.toLocaleString('id-ID')}`;
          const infoBulan = dbBulanan === null ? `Rp ${(hargaHarian * 30).toLocaleString('id-ID')} _(auto 30x hari)_` : `Rp ${hargaBulanan.toLocaleString('id-ID')}`;
          ctx.reply(
            `✅ *Harga Server Berhasil Diupdate!*\n` +
            `Server: *${targetServer.nama_server}* (\`${targetServer.domain}\`)\n\n` +
            `• Harian (1 Hari): *Rp ${hargaHarian.toLocaleString('id-ID')}*\n` +
            `• Mingguan (7 Hari): *${infoMinggu}*\n` +
            `• Bulanan (30 Hari): *${infoBulan}*`,
            { parse_mode: 'Markdown' }
          );
        }
      );
    };

    if (domainFilter) {
      db.get('SELECT id, nama_server, domain FROM Server WHERE domain = ?', [domainFilter], (err, srv) => {
        if (err || !srv) return ctx.reply('⚠️ *Server dengan domain tersebut tidak ditemukan.*', { parse_mode: 'Markdown' });
        applyUpdate(srv);
      });
    } else {
      db.all('SELECT id, nama_server, domain FROM Server', [], (err, rows) => {
        if (err || !rows || rows.length === 0) {
          return ctx.reply('⚠️ *Tidak ada server yang terdaftar.*', { parse_mode: 'Markdown' });
        }
        if (rows.length === 1) {
          return applyUpdate(rows[0]);
        }
        const list = rows.map((r) => `• \`${r.domain}\` (${r.nama_server})`).join('\n');
        return ctx.reply(
          `⚠️ *Ada lebih dari 1 server!* Sertakan domain:\n` +
          `\`/editharga <domain> ${hargaHarian} ${hargaMingguan} ${hargaBulanan}\`\n\n${list}`,
          { parse_mode: 'Markdown' }
        );
      });
    }
  });

  const singleFieldCommands = [
    { cmd: 'editnama', col: 'nama_server', label: 'Nama', numeric: false },
    { cmd: 'editauth', col: 'auth', label: 'Auth', numeric: false },
    { cmd: 'editlimitquota', col: 'quota', label: 'Quota', numeric: true },
    { cmd: 'editlimitip', col: 'iplimit', label: 'Iplimit', numeric: true },
    { cmd: 'editlimitcreate', col: 'batas_create_akun', label: 'Batas create akun', numeric: true },
    { cmd: 'edittotalcreate', col: 'total_create_akun', label: 'Total create akun', numeric: true },
  ];

  for (const item of singleFieldCommands) {
    bot.command(item.cmd, async (ctx) => {
      if (!adminIds.includes(ctx.message.from.id)) {
        return ctx.reply('⚠️ Anda tidak memiliki izin untuk menggunakan perintah ini.', { parse_mode: 'Markdown' });
      }
      const args = ctx.message.text.split(' ');
      if (args.length !== 3) {
        return ctx.reply(`⚠️ Format salah. Gunakan: \`/${item.cmd} <domain> <nilai>\``, { parse_mode: 'Markdown' });
      }
      const [domain, val] = args.slice(1);
      if (item.numeric && !/^\d+$/.test(val)) {
        return ctx.reply(`⚠️ \`${item.col}\` harus berupa angka.`, { parse_mode: 'Markdown' });
      }
      const parsedVal = item.numeric ? parseInt(val, 10) : val;

      db.run(`UPDATE Server SET ${item.col} = ? WHERE domain = ?`, [parsedVal, domain], function (err) {
        if (err) return ctx.reply(`⚠️ Kesalahan saat mengedit ${item.label.toLowerCase()} server.`, { parse_mode: 'Markdown' });
        if (this.changes === 0) return ctx.reply('⚠️ Server tidak ditemukan.', { parse_mode: 'Markdown' });
        ctx.reply(`✅ ${item.label} server \`${domain}\` berhasil diubah menjadi \`${val}\`.`, { parse_mode: 'Markdown' });
      });
    });
  }

  bot.command('editdomain', async (ctx) => {
    if (!adminIds.includes(ctx.message.from.id)) {
      return ctx.reply('⚠️ Anda tidak memiliki izin untuk menggunakan perintah ini.', { parse_mode: 'Markdown' });
    }
    const args = ctx.message.text.split(' ');
    if (args.length !== 3) {
      return ctx.reply('⚠️ Format salah. Gunakan: `/editdomain <old_domain> <new_domain>`', { parse_mode: 'Markdown' });
    }
    const [old_domain, new_domain] = args.slice(1);
    db.run('UPDATE Server SET domain = ? WHERE domain = ?', [new_domain, old_domain], function (err) {
      if (err) return ctx.reply('⚠️ Kesalahan saat mengedit domain server.', { parse_mode: 'Markdown' });
      if (this.changes === 0) return ctx.reply('⚠️ Server tidak ditemukan.', { parse_mode: 'Markdown' });
      ctx.reply(`✅ Domain server \`${old_domain}\` berhasil diubah menjadi \`${new_domain}\`.`, { parse_mode: 'Markdown' });
    });
  });

  // === ACTIONS SERVER ===
  bot.action('addserver', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply('🌐 *Silahkan masukkan domain/ip server:*', { parse_mode: 'Markdown' });
    userState[ctx.from.id] = { step: 'addserver' };
  });

  bot.action('detailserver', async (ctx) => {
    await ctx.answerCbQuery();
    db.all('SELECT * FROM Server', [], async (err, servers) => {
      if (err || servers.length === 0) {
        return ctx.reply('⚠️ *PERHATIAN! Tidak ada server yang tersedia saat ini.*', { parse_mode: 'Markdown' });
      }
      const buttons = [];
      for (let i = 0; i < servers.length; i += 2) {
        const row = [{ text: servers[i].nama_server, callback_data: `server_detail_${servers[i].id}` }];
        if (i + 1 < servers.length) row.push({ text: servers[i + 1].nama_server, callback_data: `server_detail_${servers[i + 1].id}` });
        buttons.push(row);
      }
      await ctx.reply('📋 *Silahkan pilih server untuk melihat detail:*', {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'Markdown',
      });
    });
  });

  bot.action(/server_detail_(\d+)/, async (ctx) => {
    const serverId = ctx.match[1];
    db.get('SELECT * FROM Server WHERE id = ?', [serverId], async (err, server) => {
      if (err || !server) return ctx.reply('⚠️ *PERHATIAN! Server tidak ditemukan.*', { parse_mode: 'Markdown' });
      const serverDetails = `📋 *Detail Server* 📋\n\n` +
        `🌏 *Domain:* \`${server.domain}\`\n` +
        `🔑 *Auth:* \`${server.auth}\`\n` +
        `🏷️ *Nama Server:* \`${server.nama_server}\`\n` +
        `🌤 *Quota:* \`${server.quota}\`\n` +
        `🚀 *Limit IP:* \`${server.iplimit}\`\n` +
        `🔢 *Batas Create Akun:* \`${server.batas_create_akun}\`\n` +
        `📋 *Total Create Akun:* \`${server.total_create_akun}\`\n` +
        `💵 *Harga:* \`Rp ${server.harga}\`\n\n`;
      await ctx.reply(serverDetails, { parse_mode: 'Markdown' });
    });
  });

  bot.action('listserver', async (ctx) => {
    await ctx.answerCbQuery();
    const userId = ctx.from.id;
    const userRole = await new Promise((resolve) => {
      db.get('SELECT role FROM users WHERE user_id = ?', [userId], (err, row) => resolve(!err && row ? row.role : 'member'));
    });

    let resellerDiscount = 0;
    if (userRole === 'reseller') {
      resellerDiscount = await new Promise((resolve) => {
        db.get('SELECT discount_percent FROM reseller_config WHERE id = 1', (err, row) => resolve(!err && row ? row.discount_percent : 0));
      });
    }

    db.all('SELECT * FROM Server', [], async (err, servers) => {
      if (err || servers.length === 0) {
        return ctx.reply('⚠️ *PERHATIAN! Tidak ada server yang tersedia saat ini.*', { parse_mode: 'Markdown' });
      }
      let serverList = '📜 *Daftar Server* 📜\n\n';
      servers.forEach((server) => {
        let hargaHarian = Number(server.harga) || 0;
        let hargaMingguan = Number(server.harga_mingguan) > 0 ? Number(server.harga_mingguan) : (hargaHarian * 7);
        let hargaBulanan = Number(server.harga_bulanan) > 0 ? Number(server.harga_bulanan) : (hargaHarian * 30);
        if (userRole === 'reseller' && resellerDiscount > 0) {
          hargaHarian = Math.floor(hargaHarian * (100 - resellerDiscount) / 100);
          hargaMingguan = Math.floor(hargaMingguan * (100 - resellerDiscount) / 100);
          hargaBulanan = Math.floor(hargaBulanan * (100 - resellerDiscount) / 100);
        }
        serverList += `━━━━━━━━━━━━━━━━━━━━━━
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
          `👥 Total Create Akun: ${server.total_create_akun}/${server.batas_create_akun}\n\n`;
      });
      serverList += `\nTotal Jumlah Server: ${servers.length}`;
      await ctx.reply(serverList, { parse_mode: 'Markdown' });
    });
  });

  bot.action('resetdb', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply('🚨 *PERHATIAN! Anda akan menghapus semua server yang tersedia. Apakah Anda yakin?*', {
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ Ya', callback_data: 'confirm_resetdb' }],
          [{ text: '❌ Tidak', callback_data: 'cancel_resetdb' }],
        ],
      },
      parse_mode: 'Markdown',
    });
  });

  bot.action('confirm_resetdb', async (ctx) => {
    await ctx.answerCbQuery();
    db.run('DELETE FROM Server', async (err) => {
      if (err) return ctx.reply('❌ *Terjadi kesalahan saat mereset database.*', { parse_mode: 'Markdown' });
      await ctx.reply('🚨 *PERHATIAN! Database telah DIRESET SEPENUHNYA. Semua server telah DIHAPUS TOTAL.*', { parse_mode: 'Markdown' });
    });
  });

  bot.action('cancel_resetdb', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply('❌ *Proses reset database dibatalkan.*', { parse_mode: 'Markdown' });
  });

  bot.action('deleteserver', async (ctx) => {
    await ctx.answerCbQuery();
    db.all('SELECT * FROM Server', [], (err, servers) => {
      if (err || servers.length === 0) {
        return ctx.reply('⚠️ *PERHATIAN! Tidak ada server yang tersedia saat ini.*', { parse_mode: 'Markdown' });
      }
      const keyboard = servers.map(s => [{ text: s.nama_server, callback_data: `confirm_delete_server_${s.id}` }]);
      keyboard.push([{ text: '🔙 Kembali ke Menu Utama', callback_data: 'send_main_menu' }]);
      ctx.reply('🗑️ *Pilih server yang ingin dihapus:*', {
        reply_markup: { inline_keyboard: keyboard },
        parse_mode: 'Markdown',
      });
    });
  });

  bot.action(/confirm_delete_server_(\d+)/, async (ctx) => {
    db.run('DELETE FROM Server WHERE id = ?', [ctx.match[1]], function (err) {
      if (err) return ctx.reply('⚠️ *PERHATIAN! Terjadi kesalahan saat menghapus server.*', { parse_mode: 'Markdown' });
      if (this.changes === 0) return ctx.reply('⚠️ *PERHATIAN! Server tidak ditemukan.*', { parse_mode: 'Markdown' });
      ctx.reply('✅ *Server berhasil dihapus.*', { parse_mode: 'Markdown' });
    });
  });

  bot.action('editserver_limit_ip', (ctx) => promptSelectServerForEdit(ctx, '📊 *Silahkan pilih server untuk mengedit limit IP:*', 'edit_limit_ip'));
  bot.action('editserver_batas_create_akun', (ctx) => promptSelectServerForEdit(ctx, '📊 *Silahkan pilih server untuk mengedit batas create akun:*', 'edit_batas_create_akun'));
  bot.action('editserver_total_create_akun', (ctx) => promptSelectServerForEdit(ctx, '📊 *Silahkan pilih server untuk mengedit total create akun:*', 'edit_total_create_akun'));
  bot.action('editserver_quota', (ctx) => promptSelectServerForEdit(ctx, '📊 *Silahkan pilih server untuk mengedit quota:*', 'edit_quota'));
  bot.action('editserver_auth', (ctx) => promptSelectServerForEdit(ctx, '🌐 *Silahkan pilih server untuk mengedit auth:*', 'edit_auth'));
  bot.action('editserver_harga', (ctx) => promptSelectServerForEdit(ctx, '💰 *Silahkan pilih server untuk mengedit harga:*', 'edit_harga'));
  bot.action('editserver_domain', (ctx) => promptSelectServerForEdit(ctx, '🌐 *Silahkan pilih server untuk mengedit domain:*', 'edit_domain'));
  bot.action('nama_server_edit', (ctx) => promptSelectServerForEdit(ctx, '🏷️ *Silahkan pilih server untuk mengedit nama:*', 'edit_nama'));

    bot.action(/edit_harga_(\d+)/, async (ctx) => {
    await ctx.answerCbQuery();
    const serverId = ctx.match[1];
    userState[ctx.from.id] = { step: 'edit_harga', serverId };
    await ctx.reply(
      '💰 Silahkan masukkan harga server baru: <hari> <minggu> <bulan>\n\n500 2800 9000',
      { parse_mode: 'Markdown' }
    );
  });
  bot.action(/edit_batas_create_akun_(\d+)/, async (ctx) => {
    userState[ctx.from.id] = { step: 'edit_batas_create_akun', serverId: ctx.match[1] };
    await ctx.reply('📊 *Silahkan masukkan batas create akun server baru:*', { parse_mode: 'Markdown' });
  });
  bot.action(/edit_total_create_akun_(\d+)/, async (ctx) => {
    userState[ctx.from.id] = { step: 'edit_total_create_akun', serverId: ctx.match[1] };
    await ctx.reply('📊 *Silahkan masukkan total create akun server baru:*', { parse_mode: 'Markdown' });
  });
  bot.action(/edit_limit_ip_(\d+)/, async (ctx) => {
    userState[ctx.from.id] = { step: 'edit_limit_ip', serverId: ctx.match[1] };
    await ctx.reply('📊 *Silahkan masukkan limit IP server baru:*', { parse_mode: 'Markdown' });
  });
  bot.action(/edit_quota_(\d+)/, async (ctx) => {
    userState[ctx.from.id] = { step: 'edit_quota', serverId: ctx.match[1] };
    await ctx.reply('📊 *Silahkan masukkan quota server baru:*', { parse_mode: 'Markdown' });
  });
  bot.action(/edit_auth_(\d+)/, async (ctx) => {
    userState[ctx.from.id] = { step: 'edit_auth', serverId: ctx.match[1] };
    await ctx.reply('✏️ *Silahkan kirim auth server baru sekarang:*', { parse_mode: 'Markdown' });
  });
  bot.action(/edit_domain_(\d+)/, async (ctx) => {
    userState[ctx.from.id] = { step: 'edit_domain', serverId: ctx.match[1] };
    await ctx.reply('🌐 *Silahkan kirim domain server baru sekarang:*', { parse_mode: 'Markdown' });
  });
  bot.action(/edit_nama_(\d+)/, async (ctx) => {
    userState[ctx.from.id] = { step: 'edit_nama', serverId: ctx.match[1] };
    await ctx.reply('🏷️ *Silahkan kirim nama server baru sekarang:*', { parse_mode: 'Markdown' });
  });

  // === TEXT WIZARD SERVER ===
  bot.on('text', async (ctx, next) => {
    const userId = ctx.from.id;
    const teks = ctx.message?.text?.trim();
    const state = userState[userId];
    if (!teks || teks.startsWith('/') || !state || !state.step) return next();

    const isSkipCf = (val) => val === '-' || /^skip$/i.test(val);

    if (state.step === 'addserver') {
      state.step = 'addserver_domain_cf';
      state.domain = teks;
      return ctx.reply('☁️ *Silahkan masukkan domain CloudFront (ketik `-` atau `skip` jika tidak ada):*', { parse_mode: 'Markdown' });
    }
    if (state.step === 'addserver_domain_cf') {
      state.domain_cf = isSkipCf(teks) ? '' : teks;
      state.step = 'addserver_auth';
      return ctx.reply('🔑 *Silahkan masukkan auth server:*', { parse_mode: 'Markdown' });
    }
    if (state.step === 'addserver_auth') {
      state.step = 'addserver_nama_server';
      state.auth = teks;
      return ctx.reply('🏷️ *Silahkan masukkan nama server:*', { parse_mode: 'Markdown' });
    }
    if (state.step === 'addserver_nama_server') {
      state.step = 'addserver_quota';
      state.nama_server = teks;
      return ctx.reply('📊 *Silahkan masukkan quota server:*', { parse_mode: 'Markdown' });
    }
    if (state.step === 'addserver_quota') {
      const quota = parseInt(teks, 10);
      if (isNaN(quota)) return ctx.reply('⚠️ *Quota tidak valid.*', { parse_mode: 'Markdown' });
      state.step = 'addserver_iplimit';
      state.quota = quota;
      return ctx.reply('🔢 *Silahkan masukkan limit IP server:*', { parse_mode: 'Markdown' });
    }
    if (state.step === 'addserver_iplimit') {
      const iplimit = parseInt(teks, 10);
      if (isNaN(iplimit)) return ctx.reply('⚠️ *Limit IP tidak valid.*', { parse_mode: 'Markdown' });
      state.step = 'addserver_batas_create_akun';
      state.iplimit = iplimit;
      return ctx.reply('🔢 *Silahkan masukkan batas create akun server:*', { parse_mode: 'Markdown' });
    }
    if (state.step === 'addserver_batas_create_akun') {
      const batas = parseInt(teks, 10);
      if (isNaN(batas)) return ctx.reply('⚠️ *Batas create akun tidak valid.*', { parse_mode: 'Markdown' });
      state.step = 'addserver_harga';
      state.batas_create_akun = batas;
      return ctx.reply('💰 *Silahkan masukkan harga server (<hari> <minggu> <bulan>):*\n\nContoh: `200 1500 5000`', { parse_mode: 'Markdown' });
    }
    if (state.step === 'addserver_harga') {
      const parts = teks.trim().split(/\s+/);
      let hargaHari, dbMingguan, dbBulanan;

      if (parts.length === 1 && /^\d+$/.test(parts[0])) {
        hargaHari = parseInt(parts[0], 10);
        dbMingguan = null;
        dbBulanan = null;
      } else if (parts.length === 3 && parts.every((v) => /^\d+$/.test(v))) {
        hargaHari = parseInt(parts[0], 10);
        const hMinggu = parseInt(parts[1], 10);
        const hBulan = parseInt(parts[2], 10);
        dbMingguan = hMinggu === 0 ? null : hMinggu;
        dbBulanan = hBulan === 0 ? null : hBulan;
      } else {
        return ctx.reply('⚠️ *Format harga tidak valid.* Masukkan 1 angka atau 3 angka: `<hari> <minggu> <bulan>` (contoh: `200 1500 5000`).', { parse_mode: 'Markdown' });
      }

      if (isNaN(hargaHari) || hargaHari <= 0) {
        return ctx.reply('⚠️ *Harga harian harus lebih dari 0.*', { parse_mode: 'Markdown' });
      }

      const { domain, domain_cf = '', auth, nama_server, quota, iplimit, batas_create_akun } = state;
      db.run(
        'INSERT INTO Server (domain, domain_cf, auth, nama_server, quota, iplimit, batas_create_akun, harga, harga_mingguan, harga_bulanan, total_create_akun) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
        [domain, domain_cf, auth, nama_server, quota, iplimit, batas_create_akun, hargaHari, dbMingguan, dbBulanan],
        (err) => {
          if (err) {
            ctx.reply('❌ *Terjadi kesalahan saat menambahkan server baru.*', { parse_mode: 'Markdown' });
          } else {
            const infoMinggu = dbMingguan === null ? `Rp ${(hargaHari * 7).toLocaleString('id-ID')} _(auto 7x hari)_` : `Rp ${dbMingguan.toLocaleString('id-ID')}`;
            const infoBulan = dbBulanan === null ? `Rp ${(hargaHari * 30).toLocaleString('id-ID')} _(auto 30x hari)_` : `Rp ${dbBulanan.toLocaleString('id-ID')}`;
            ctx.reply(
              `✅ *Server baru dengan domain ${domain} telah berhasil ditambahkan.*\n\n📄 *Detail Server:*\n- Domain: ${domain}\n- CloudFront: ${domain_cf || '-'}\n- Auth: ${auth}\n- Nama Server: ${nama_server}\n- Quota: ${quota}\n- Limit IP: ${iplimit}\n- Batas Create Akun: ${batas_create_akun}\n- Harga Harian: *Rp ${hargaHari.toLocaleString('id-ID')}*\n- Harga Mingguan: ${infoMinggu}\n- Harga Bulanan: ${infoBulan}`,
              { parse_mode: 'Markdown' }
            );
          }
        }
      );
      delete userState[userId];
      return;
    }



    if (state.step === 'edit_harga') {
      const parts = teks.trim().split(/\s+/);
      const serverId = state.serverId;
      delete userState[userId];

      if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
        const hDay = parseInt(parts[0], 10);
        const hWeek = parseInt(parts[1], 10);
        const hMonth = parseInt(parts[2], 10);
        if (hDay <= 0) {
          return ctx.reply('⚠️ *Harga harian harus lebih dari 0.*', { parse_mode: 'Markdown' });
        }
        return db.run(
          'UPDATE Server SET harga = ?, harga_mingguan = ?, harga_bulanan = ? WHERE id = ?',
          [hDay, hWeek === 0 ? null : hWeek, hMonth === 0 ? null : hMonth, serverId],
          (err) => {
            if (err) return ctx.reply('❌ *Gagal mengupdate harga server.*', { parse_mode: 'Markdown' });
            return ctx.reply(
              `✅ *Harga server berhasil diupdate!*\n• Harian: *Rp ${hDay.toLocaleString('id-ID')}*\n• Mingguan: *Rp ${(hWeek > 0 ? hWeek : hDay * 7).toLocaleString('id-ID')}*\n• Bulanan: *Rp ${(hMonth > 0 ? hMonth : hDay * 30).toLocaleString('id-ID')}*`,
              { parse_mode: 'Markdown' }
            );
          }
        );
      }

      if (parts.length === 1 && /^\d+$/.test(parts[0])) {
        const hDay = parseInt(parts[0], 10);
        if (hDay <= 0) {
          return ctx.reply('⚠️ *Harga harian harus lebih dari 0.*', { parse_mode: 'Markdown' });
        }
        return db.run('UPDATE Server SET harga = ? WHERE id = ?', [hDay, serverId], (err) => {
          if (err) return ctx.reply('❌ *Gagal mengupdate harga server.*', { parse_mode: 'Markdown' });
          return ctx.reply(`✅ *Harga harian server berhasil diupdate menjadi Rp ${hDay.toLocaleString('id-ID')}.*`, { parse_mode: 'Markdown' });
        });
      }

      return ctx.reply('⚠️ *Format angka tidak valid.* Ketik `<hari> <minggu> <bulan>` atau angka harian saja.', { parse_mode: 'Markdown' });
    }
    if (state.step === 'edit_domain') {
      state.newDomain = teks;
      state.step = 'edit_domain_cf_after_domain';
      return ctx.reply('☁️ *Silahkan kirim domain CloudFront baru (ketik `-` atau `skip` jika tidak ada):*', { parse_mode: 'Markdown' });
    }
    if (state.step === 'edit_domain_cf_after_domain') {
      const newCf = isSkipCf(teks) ? '' : teks;
      const serverId = state.serverId;
      const newDomain = state.newDomain;
      delete userState[userId];
      db.run('UPDATE Server SET domain = ?, domain_cf = ? WHERE id = ?', [newDomain, newCf, serverId], function (err) {
        if (err) {
          return ctx.reply('⚠️ *Kesalahan saat mengedit domain server.*', { parse_mode: 'Markdown' });
        }
        return ctx.reply(
          `✅ *Domain server berhasil diubah.*\n- Domain: \`${newDomain}\`\n- CloudFront: \`${newCf || '-'}\``,
          { parse_mode: 'Markdown' }
        );
      });
      return;
    }

    const editMap = {
      edit_batas_create_akun: { col: 'batas_create_akun', label: 'batas create akun', num: true },
      edit_limit_ip: { col: 'iplimit', label: 'limit IP', num: true },
      edit_quota: { col: 'quota', label: 'quota', num: true },
      edit_auth: { col: 'auth', label: 'auth', num: false },
      edit_nama: { col: 'nama_server', label: 'nama server', num: false },
      edit_total_create_akun: { col: 'total_create_akun', label: 'total create akun', num: true },
    };
    if (editMap[state.step]) {
      const cfg = editMap[state.step];
      if (cfg.num && (isNaN(parseInt(teks, 10)) || parseInt(teks, 10) < 0)) {
        return ctx.reply(`⚠️ *${cfg.label} tidak valid.* Masukkan angka positif yang valid.`, { parse_mode: 'Markdown' });
      }
      const val = cfg.num ? parseInt(teks, 10) : teks;
      const serverId = state.serverId;
      delete userState[userId];
      db.run(`UPDATE Server SET ${cfg.col} = ? WHERE id = ?`, [val, serverId], function (err) {
        if (err) {
          return ctx.reply(`⚠️ *Kesalahan saat mengedit ${cfg.label} server.*`, { parse_mode: 'Markdown' });
        }
        return ctx.reply(`✅ *${cfg.label.charAt(0).toUpperCase() + cfg.label.slice(1)} server berhasil diubah menjadi \`${val}\`.*`, { parse_mode: 'Markdown' });
      });
      return;
    }
    return next();
  });
}

module.exports = {
  registerAdminServer,
  handleEditHarga,
  handleEditBatasCreateAkun,
  handleEditTotalCreateAkun,
  handleEditiplimit,
  handleEditQuota,
  handleEditAuth,
  handleEditDomain,
  handleEditNama,
};
