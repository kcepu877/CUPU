const { exec } = require('child_process');
const os = require('os');
const axios = require('axios');
const sqlite3 = require('sqlite3').verbose();
const { adminIds, dbPath } = require('./config');

const msDb = new sqlite3.Database(dbPath || './sellvpn.db');

const CANDIDATE_SYSTEMD = [
  'xray',
  'nginx',
  'haproxy',
  'dropbear',
  'openvpn',
  'ssh',
  'sshd',
  'fail2ban',
  'mysql',
  'mariadb',
  'redis-server',
  'apisellvpn',
  'cron'
];

const MS_RESTART_UNITS = [
  'xray', 'nginx', 'haproxy', 'dropbear', 'openvpn',
  'ssh', 'sshd', 'fail2ban', 'mysql', 'mariadb',
  'redis-server', 'apisellvpn', 'cron', 'squid',
  'noobzvpns', 'noobzvpn', 'slowdns', 'dnstt', 'sshws', 'ws-epro', 'stunnel4'
];

function runCmd(cmd, timeoutMs = 15000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        out: (stdout || '').trim(),
        err: (stderr || (err && err.message) || '').trim()
      });
    });
  });
}

function isAdmin(ctx) {
  return Boolean(ctx && ctx.from && Array.isArray(adminIds) && adminIds.includes(ctx.from.id));
}

function formatUptime(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${d}h ${h}j ${m}m`;
}

async function detectSystemdServices() {
  const found = [];
  for (const unit of CANDIDATE_SYSTEMD) {
    const chk = await runCmd(`systemctl is-active ${unit} 2>/dev/null || true`);
    const state = (chk.out || '').trim();
    if (state === 'active' || state === 'activating' || state === 'reloading') {
      if (!found.some((x) => x.unit === unit)) {
        found.push({ unit, state });
      }
    }
  }
  return found;
}

async function getPm2Processes() {
  const res = await runCmd(
    `pm2 jlist 2>/dev/null | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')||'[]'); console.log(JSON.stringify(d.map(x=>({name:x.name,status:(x.pm2_env&&x.pm2_env.status)||'unknown',mem:x.monit?Math.round((x.monit.memory||0)/1048576):0,cpu:x.monit?x.monit.cpu:0}))))"`
  );
  try {
    const parsed = JSON.parse(res.out || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function getAllServersFromDb() {
  return new Promise((resolve) => {
    msDb.all(
      'SELECT id, nama_server, domain, domain_cf, auth, harga, harga_mingguan, harga_bulanan, total_create_akun, batas_create_akun FROM Server ORDER BY id ASC',
      (err, rows) => resolve(!err && Array.isArray(rows) ? rows : [])
    );
  });
}

function getServerRowById(serverId) {
  return new Promise((resolve) => {
    msDb.get(
      'SELECT id, nama_server, domain, domain_cf, auth, harga, harga_mingguan, harga_bulanan, total_create_akun, batas_create_akun FROM Server WHERE id = ?',
      [serverId],
      (err, row) => resolve(!err && row ? row : null)
    );
  });
}

function resolveServerTarget(srv) {
  const raw = String((srv && srv.domain) || '').trim();
  const host = raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const port = 5888;
  const auth = String((srv && srv.auth) || '').trim();
  return { host, port, auth };
}

function formatPanelGrid(panel = []) {
  const map = {};
  for (const item of panel) {
    if (item && item.label) map[item.label] = Boolean(item.on);
  }
  const cell = (lbl) => `${lbl.padEnd(10, ' ')} : ${map[lbl] ? '[ ON ]' : '[ OFF ]'}`;
  return [
    `${cell('SSH + WS')} ${cell('Xray Core')} ${cell('Nginx')}`,
    `${cell('HAProxy')} ${cell('OpenVPN')} ${cell('Squid')}`,
    `${cell('NoobzVPN')} ${cell('API')} ${cell('SlowDNS')}`
  ].join('\n');
}

async function fetchRemoteServiceStatus(srv) {
  const { host, port, auth } = resolveServerTarget(srv);
  if (!host) return { ok: false, host: '', port, error: 'Host/domain kosong', panel: [], units: [] };
  try {
    const res = await axios.get(`http://${host}:${port}/service/status`, {
      params: { auth },
      timeout: 5000
    });
    if (res.data && (res.data.status === 'ok' || Array.isArray(res.data.panel))) {
      return {
        ok: true,
        host,
        port,
        panel: Array.isArray(res.data.panel) ? res.data.panel : [],
        units: Array.isArray(res.data.units) ? res.data.units : []
      };
    }
    return {
      ok: false,
      host,
      port,
      error: (res.data && res.data.message) || 'Respons tidak valid',
      panel: [],
      units: []
    };
  } catch (err) {
    const codeMsg = err && err.code ? `${err.code}: ` : '';
    return {
      ok: false,
      host,
      port,
      error: `${codeMsg}${(err && err.message) || 'Gagal terhubung'}`.slice(0, 120),
      panel: [],
      units: []
    };
  }
}

async function restartRemoteService(srv, unit) {
  const { host, port, auth } = resolveServerTarget(srv);
  if (!host) return { ok: false, error: 'Host/domain kosong' };
  try {
    const res = await axios.get(`http://${host}:${port}/service/restart`, {
      params: { auth, unit },
      timeout: 22000
    });
    if (res.data && res.data.status === 'ok') {
      return { ok: true, message: res.data.message || `Service ${unit} di-restart` };
    }
    return { ok: false, error: (res.data && res.data.message) || 'Gagal restart' };
  } catch (err) {
    const detail = err && err.response && err.response.data && err.response.data.message;
    return { ok: false, error: detail || (err && err.message) || 'Error restart' };
  }
}

async function rebootRemoteServer(srv) {
  const { host, port, auth } = resolveServerTarget(srv);
  if (!host) return { ok: false, error: 'Host/domain kosong' };
  try {
    const res = await axios.get(`http://${host}:${port}/vps/reboot`, {
      params: { auth },
      timeout: 8000
    });
    if (res.data && res.data.status === 'ok') {
      return { ok: true, message: res.data.message || 'Perintah reboot dikirim' };
    }
    return { ok: false, error: (res.data && res.data.message) || 'Gagal reboot' };
  } catch (err) {
    const detail = err && err.response && err.response.data && err.response.data.message;
    return { ok: false, error: detail || (err && err.message) || 'Error koneksi saat reboot' };
  }
}

async function renderSystemPanel(ctx, edit = false) {
  const text =
    `🖥️ *VPS & SERVICE CONTROL*\n` +
    `Kelola status Bot, API, Xray/Systemd, Multi-Server, dan Reboot VPS:`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: '📊 Status Bot, API & VPS', callback_data: 'sys_info' },
        { text: '🌐 Multi-Server', callback_data: 'sys_ms_list' }
      ],
      [
        { text: '⚙️ Restart Systemd', callback_data: 'sys_sd_menu' },
        { text: '🤖 Restart Bot & API', callback_data: 'sys_pm2_menu' }
      ],
      [
        { text: '🧹 Drop RAM Cache', callback_data: 'sys_dropcache_exec' },
        { text: '⚡ Reboot VPS', callback_data: 'sys_reboot_confirm' }
      ],
      [
        { text: '⬅️ Kembali', callback_data: 'admin_menu' }
      ]
    ]
  };

  if (edit && ctx.callbackQuery) {
    return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: keyboard }).catch(() => {});
  }
  return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: keyboard });
}

function registerAdminSystem(bot) {
  bot.command(['vps', 'sys'], async (ctx) => {
    if (!isAdmin(ctx)) return ctx.reply('❌ Khusus admin.');
    return renderSystemPanel(ctx, false);
  });

  bot.action('sys_panel', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery();
    return renderSystemPanel(ctx, true);
  });

  bot.action('sys_info', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery('Memuat status...');

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const memPct = ((usedMem / totalMem) * 100).toFixed(1);
    const load1 = os.loadavg()[0].toFixed(2);

    const [disk, pm2List, sdList] = await Promise.all([
      runCmd("df -h / | awk 'NR==2{print $3\"/\"$2\" (\"$5\")\"}'"),
      getPm2Processes(),
      detectSystemdServices()
    ]);

    const pm2Lines = pm2List.length
      ? pm2List.map((p) => `  • \`${p.name}\`: *${p.status}* (${p.mem}MB, ${p.cpu}%)`).join('\n')
      : '  • Tidak ada proses PM2';

    const sdLines = sdList.length
      ? sdList.map((s) => `  • \`${s.unit}\`: *${s.state}*`).join('\n')
      : '  • Tidak ada service systemd aktif terdeteksi';

    const msg =
      `📊 *STATUS VPS, BOT & API*\n` +
      `• Hostname: \`${os.hostname()}\`\n` +
      `• Uptime: \`${formatUptime(os.uptime())}\`\n` +
      `• Load (1m): \`${load1}\` (${os.cpus().length} vCPU)\n` +
      `• RAM: \`${(usedMem / 1048576).toFixed(0)}MB / ${(totalMem / 1048576).toFixed(0)}MB (${memPct}%)\`\n` +
      `• Disk /: \`${disk.out || '-'}\`\n\n` +
      `🤖 *Bot & API (PM2):*\n${pm2Lines}\n\n` +
      `⚙️ *Systemd Aktif:*\n${sdLines}`;

    return ctx.editMessageText(msg, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '⚙️ Restart Systemd', callback_data: 'sys_sd_menu' },
            { text: '🤖 Restart Bot/API', callback_data: 'sys_pm2_menu' }
          ],
          [
            { text: '🔄 Refresh', callback_data: 'sys_info' },
            { text: '⬅️ Menu VPS', callback_data: 'sys_panel' }
          ]
        ]
      }
    }).catch(() => {});
  });

  bot.action('sys_ms_list', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery('Memuat daftar server...');

    const servers = await getAllServersFromDb();
    if (!servers.length) {
      return ctx.editMessageText(
        '🌐 *MULTI-SERVER MONITOR (PORT 5888)*\n\nBelum ada server terdaftar di database.',
        {
          parse_mode: 'Markdown',
          reply_markup: { inline_keyboard: [[{ text: '⬅️ Menu VPS', callback_data: 'sys_panel' }]] }
        }
      ).catch(() => {});
    }

    const rows = servers.map((srv) => {
      const { host, port } = resolveServerTarget(srv);
      const label = srv.nama_server || srv.domain || `Server #${srv.id}`;
      return [{ text: `🖥️ ${label} (${host}:${port})`, callback_data: `sys_ms_srv_${srv.id}` }];
    });
    rows.push([{ text: '🔄 Cek Semua Server', callback_data: 'sys_ms_all' }]);
    rows.push([{ text: '⬅️ Menu VPS', callback_data: 'sys_panel' }]);

    return ctx.editMessageText(
      `🌐 *MULTI-SERVER MONITOR (PORT 5888)*\nTotal server terdaftar: *${servers.length}*\nPilih server untuk memantau status service & restart:`,
      { parse_mode: 'Markdown', reply_markup: { inline_keyboard: rows } }
    ).catch(() => {});
  });

  bot.action('sys_ms_all', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery('Mengecek semua server...');

    const servers = await getAllServersFromDb();
    if (!servers.length) {
      return ctx.editMessageText('🌐 Tidak ada server terdaftar.', {
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Kembali', callback_data: 'sys_ms_list' }]] }
      }).catch(() => {});
    }

    const checks = await Promise.all(
      servers.map(async (srv) => ({ srv, st: await fetchRemoteServiceStatus(srv) }))
    );

    const blocks = checks.map(({ srv, st }) => {
      const nama = srv.nama_server || srv.domain || `Server #${srv.id}`;
      const cap = `${srv.total_create_akun || 0}/${srv.batas_create_akun || 0}`;
      const hostPort = `${st.host || '-'}${st.port ? ':' + st.port : ''}`;
      if (!st.ok) {
        return `🔴 *ID ${srv.id} — ${nama}* (${hostPort}) | \`${cap}\`\n   ⚠️ ${st.error}`;
      }
      const onCount = st.panel.filter((x) => x.on).length;
      const totCount = st.panel.length;
      return `🟢 *ID ${srv.id} — ${nama}* (${hostPort}) | \`${cap}\` | *ON: ${onCount}/${totCount}*\n\`\`\`\n${formatPanelGrid(st.panel)}\n\`\`\``;
    });

    const msg = `📡 *RINGKASAN SEMUA SERVER (PORT 5888)*\n\n${blocks.join('\n\n')}`.slice(0, 3950);

    return ctx.editMessageText(msg, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🔄 Refresh Semua', callback_data: 'sys_ms_all' },
            { text: '📋 Pilih Per Server', callback_data: 'sys_ms_list' }
          ],
          [{ text: '⬅️ Menu VPS', callback_data: 'sys_panel' }]
        ]
      }
    }).catch(() => {});
  });

  bot.action(/^sys_ms_srv_(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    const serverId = Number(ctx.match[1]);
    await ctx.answerCbQuery('Memuat status server...');

    const srv = await getServerRowById(serverId);
    if (!srv) {
      return ctx.editMessageText('❌ Server tidak ditemukan di database.', {
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Daftar Server', callback_data: 'sys_ms_list' }]] }
      }).catch(() => {});
    }

    const st = await fetchRemoteServiceStatus(srv);
    const nama = srv.nama_server || srv.domain || `Server #${srv.id}`;
    const cap = `${srv.total_create_akun || 0}/${srv.batas_create_akun || 0}`;
    const hostPort = `${st.host || '-'}:${st.port}`;

    const bodyText = st.ok
      ? `🖥️ *SERVER: ${nama}* (ID: \`${srv.id}\`)\n` +
        `• Endpoint: \`${hostPort}\`\n` +
        `• Akun: \`${cap}\`\n\n` +
        `\`\`\`\n${formatPanelGrid(st.panel)}\n\`\`\`\n` +
        `Pilih layanan di bawah untuk restart:`
      : `🖥️ *SERVER: ${nama}* (ID: \`${srv.id}\`)\n` +
        `• Endpoint: \`${hostPort}\`\n` +
        `• Akun: \`${cap}\`\n\n` +
        `❌ *Status API:* ${st.error}`;

    const unitButtons = [];
    const availableUnits = st.ok && st.panel.length
      ? st.panel.map((x) => x.unit).filter((u, i, arr) => u && arr.indexOf(u) === i)
      : ['xray', 'nginx', 'haproxy', 'openvpn', 'squid', 'apisellvpn'];

    for (let i = 0; i < availableUnits.length; i += 3) {
      const chunk = availableUnits.slice(i, i + 3);
      unitButtons.push(
        chunk.map((u) => ({ text: `🔄 ${u}`, callback_data: `sys_ms_ask_${srv.id}_${u}` }))
      );
    }

    unitButtons.push([
      { text: '⚡ Reboot VPS', callback_data: `sys_ms_reb_ask_${srv.id}` },
      { text: '🔄 Refresh', callback_data: `sys_ms_srv_${srv.id}` }
    ]);
    unitButtons.push([
      { text: '📋 Daftar Server', callback_data: 'sys_ms_list' }
    ]);
    unitButtons.push([{ text: '⬅️ Menu VPS', callback_data: 'sys_panel' }]);

    return ctx.editMessageText(bodyText, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: unitButtons }
    }).catch(() => {});
  });

  bot.action(/^sys_ms_ask_(\d+)_([a-zA-Z0-9_.-]+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery();

    const serverId = Number(ctx.match[1]);
    const unit = ctx.match[2];
    const srv = await getServerRowById(serverId);
    const nama = (srv && (srv.nama_server || srv.domain)) || `Server #${serverId}`;

    return ctx.editMessageText(
      `⚠️ *KONFIRMASI RESTART REMOTE*\nServer: *${nama}* (ID: \`${serverId}\`)\nService/Unit: \`${unit}\`\n\nLanjutkan restart service ini?`,
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Ya, Restart', callback_data: `sys_ms_go_${serverId}_${unit}` },
              { text: '❌ Batal', callback_data: `sys_ms_srv_${serverId}` }
            ]
          ]
        }
      }
    ).catch(() => {});
  });

  bot.action(/^sys_ms_go_(\d+)_([a-zA-Z0-9_.-]+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    const serverId = Number(ctx.match[1]);
    const unit = ctx.match[2];

    if (!MS_RESTART_UNITS.includes(unit)) {
      return ctx.answerCbQuery('Unit tidak diizinkan.', { show_alert: true });
    }

    await ctx.answerCbQuery(`Merestart ${unit}...`);
    const srv = await getServerRowById(serverId);
    if (!srv) {
      return ctx.editMessageText('❌ Server tidak ditemukan.', {
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Daftar Server', callback_data: 'sys_ms_list' }]] }
      }).catch(() => {});
    }

    const res = await restartRemoteService(srv, unit);
    const nama = srv.nama_server || srv.domain || `Server #${serverId}`;
    const text = res.ok
      ? `✅ *${nama}* — Service \`${unit}\` berhasil di-restart.\n${res.message}`
      : `❌ *${nama}* — Gagal restart \`${unit}\`:\n\`${res.error}\``;

    return ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '📊 Cek Status Server', callback_data: `sys_ms_srv_${serverId}` },
            { text: '📋 Daftar Server', callback_data: 'sys_ms_list' }
          ]
        ]
      }
    }).catch(() => {});
  });

  bot.action(/^sys_ms_reb_ask_(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery();

    const serverId = Number(ctx.match[1]);
    const srv = await getServerRowById(serverId);
    if (!srv) {
      return ctx.editMessageText('❌ Server tidak ditemukan.', {
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Daftar Server', callback_data: 'sys_ms_list' }]] }
      }).catch(() => {});
    }

    const nama = srv.nama_server || srv.domain || `Server #${serverId}`;
    const { host, port } = resolveServerTarget(srv);

    return ctx.editMessageText(
      `⚡ *KONFIRMASI REBOOT REMOTE VPS*\nServer: *${nama}* (ID: \`${serverId}\`)\nEndpoint: \`${host}:${port}\`\n\nSemua layanan VPN & koneksi pada server ini akan terputus sementara. Lanjutkan reboot?`,
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '🔥 YA, REBOOT SERVER', callback_data: `sys_ms_reb_go_${serverId}` },
              { text: '❌ Batal', callback_data: `sys_ms_srv_${serverId}` }
            ]
          ]
        }
      }
    ).catch(() => {});
  });

  bot.action(/^sys_ms_reb_go_(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    const serverId = Number(ctx.match[1]);

    const srv = await getServerRowById(serverId);
    if (!srv) {
      await ctx.answerCbQuery('Server tidak ditemukan.', { show_alert: true });
      return ctx.editMessageText('❌ Server tidak ditemukan.', {
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Daftar Server', callback_data: 'sys_ms_list' }]] }
      }).catch(() => {});
    }

    await ctx.answerCbQuery('Mengirim perintah reboot...');
    const res = await rebootRemoteServer(srv);
    const nama = srv.nama_server || srv.domain || `Server #${serverId}`;

    const text = res.ok
      ? `⚡ *${nama}* — Perintah reboot berhasil dikirim.\nServer akan kembali online dalam ±1–2 menit.`
      : `❌ *${nama}* — Gagal mengirim perintah reboot:\n\`${res.error}\``;

    return ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '📊 Cek Status Server', callback_data: `sys_ms_srv_${serverId}` },
            { text: '📋 Daftar Server', callback_data: 'sys_ms_list' }
          ]
        ]
      }
    }).catch(() => {});
  });

  bot.action('sys_sd_menu', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery('Mendeteksi service systemd...');

    const activeUnits = await detectSystemdServices();
    const list = activeUnits.length ? activeUnits.map((x) => x.unit) : ['xray', 'nginx', 'ssh'];

    const rows = [];
    for (let i = 0; i < list.length; i += 2) {
      const pair = [list[i]];
      if (list[i + 1]) pair.push(list[i + 1]);
      rows.push(pair.map((u) => ({ text: `🔄 ${u}`, callback_data: `sys_sd_ask_${u}` })));
    }
    rows.push([{ text: '⬅️ Menu VPS', callback_data: 'sys_panel' }]);

    const unitListText = activeUnits.length
      ? activeUnits.map((x) => `\`${x.unit}\``).join(', ')
      : '_default_';

    return ctx.editMessageText(
      `⚙️ *RESTART SERVICE SYSTEMD*\nService aktif terdeteksi: ${unitListText}`,
      { parse_mode: 'Markdown', reply_markup: { inline_keyboard: rows } }
    ).catch(() => {});
  });

  bot.action(/^sys_sd_ask_([a-zA-Z0-9_.-]+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery();

    const unit = ctx.match[1];
    return ctx.editMessageText(
      `⚠️ *KONFIRMASI RESTART SYSTEMD*\nYakin ingin me-restart service \`${unit}\`?`,
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Ya, Restart', callback_data: `sys_sd_go_${unit}` },
              { text: '❌ Batal', callback_data: 'sys_sd_menu' }
            ]
          ]
        }
      }
    ).catch(() => {});
  });

  bot.action(/^sys_sd_go_([a-zA-Z0-9_.-]+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    const unit = ctx.match[1];
    await ctx.answerCbQuery(`Merestart ${unit}...`);

    const res = await runCmd(`systemctl restart ${unit}`, 20000);
    const text = res.ok
      ? `✅ Service systemd \`${unit}\` berhasil di-restart.`
      : `❌ Gagal restart \`${unit}\`:\n\`${(res.err || 'error').slice(0, 250)}\``;

    return ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Daftar Systemd', callback_data: 'sys_sd_menu' }]] }
    }).catch(() => {});
  });

  bot.action('sys_pm2_menu', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery('Memuat proses PM2...');

    const procs = await getPm2Processes();
    const rows = [];

    for (let i = 0; i < procs.length; i += 2) {
      const pair = [procs[i]];
      if (procs[i + 1]) pair.push(procs[i + 1]);
      rows.push(pair.map((p) => ({ text: `🔄 ${p.name}`, callback_data: `sys_pm2_ask_${p.name}` })));
    }
    rows.push([{ text: '🔄 Restart Semua PM2', callback_data: 'sys_pm2_ask_ALL' }]);
    rows.push([{ text: '⬅️ Menu VPS', callback_data: 'sys_panel' }]);

    return ctx.editMessageText('🤖 *RESTART BOT & API (PM2)*\nPilih proses yang ingin di-restart:', {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows }
    }).catch(() => {});
  });

  bot.action(/^sys_pm2_ask_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery();

    const target = ctx.match[1];
    const label = target === 'ALL' ? 'SEMUA proses PM2' : `proses PM2 \`${target}\``;

    return ctx.editMessageText(`⚠️ *KONFIRMASI RESTART PM2*\nYakin me-restart ${label}?`, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Ya, Restart', callback_data: `sys_pm2_go_${target}` },
            { text: '❌ Batal', callback_data: 'sys_pm2_menu' }
          ]
        ]
      }
    }).catch(() => {});
  });

  bot.action(/^sys_pm2_go_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    const target = ctx.match[1];
    await ctx.answerCbQuery('Merestart PM2...');

    const cmd =
      target === 'ALL'
        ? 'pm2 restart all --update-env && pm2 save'
        : `pm2 restart "${target.replace(/"/g, '')}" --update-env && pm2 save`;

    const res = await runCmd(cmd, 20000);
    const text = res.ok
      ? `✅ PM2 \`${target}\` berhasil di-restart.`
      : `❌ Gagal restart PM2 \`${target}\`:\n\`${(res.err || 'error').slice(0, 250)}\``;

    return ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Daftar PM2', callback_data: 'sys_pm2_menu' }]] }
    }).catch(() => {});
  });

  bot.action('sys_dropcache_exec', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery('Membersihkan cache RAM...');

    const res = await runCmd(
      'sync && echo 3 > /proc/sys/vm/drop_caches && free -m | awk \'NR==2{print "RAM bebas: "$4"MB / "$2"MB"}\''
    );
    const msg = res.ok
      ? `🧹 *CACHE RAM DIBERSIHKAN*\n\`${res.out || 'Selesai'}\``
      : `❌ Gagal bersihkan cache:\n\`${(res.err || 'perlu akses root').slice(0, 250)}\``;

    return ctx.editMessageText(msg, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Menu VPS', callback_data: 'sys_panel' }]] }
    }).catch(() => {});
  });

  bot.action('sys_reboot_confirm', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery();

    return ctx.editMessageText(
      `⚡ *PERINGATAN REBOOT VPS*\nSeluruh layanan Bot, API, Xray, dan koneksi VPS akan terputus sementara.\n\nLanjutkan reboot VPS?`,
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '🔥 YA, REBOOT VPS', callback_data: 'sys_reboot_go' },
              { text: '❌ Batal', callback_data: 'sys_panel' }
            ]
          ]
        }
      }
    ).catch(() => {});
  });

  bot.action('sys_reboot_go', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCbQuery('❌ Khusus admin.', { show_alert: true });
    await ctx.answerCbQuery('Mengirim perintah reboot...');
    await ctx.editMessageText('⚡ *VPS sedang di-reboot...* Silakan tunggu beberapa saat.', { parse_mode: 'Markdown' }).catch(() => {});
    runCmd('systemctl reboot || reboot', 5000);
  });
}

module.exports = { registerAdminSystem, renderSystemPanel };
