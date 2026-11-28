const fs = require('fs');
const path = require('path');
const axios = require('axios');
const QRCode = require('qrcode');
const { db } = require('./config');

const VARS_PATH = path.join(__dirname, '..', '.vars.json');
const CUPU_ENV_PATH = path.join(__dirname, '..', '.env');
const GATEWAY_ENV_PATH = '/root/gopay/.env';

const DEFAULT_GOPAY_QRIS = '00020101021126610014COM.GO-JEK.WWW01189360091436578035570210G6578035570303UMI51440014ID.CO.QRIS.WWW0215ID10243445558740303UMI5204581253033605802ID5916WARUNG BANG EPAN6009BANGKALAN61056911262070703A016304340D';

let sharedPaymentHandler = null;
const gopayCustomState = {};
const activePollers = new Map();
const settledDeposits = new Set();

function parseDotEnvFile(filePath) {
  const out = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
      const idx = trimmed.indexOf('=');
      const k = trimmed.slice(0, idx).trim();
      let v = trimmed.slice(idx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      out[k] = v;
    }
  } catch (e) {}
  return out;
}

function getGatewayConfig() {
  const cupuEnv = parseDotEnvFile(CUPU_ENV_PATH);
  const gwEnv = parseDotEnvFile(GATEWAY_ENV_PATH);
  const baseUrl = (
    process.env.GOPAY_GATEWAY_URL ||
    cupuEnv.GOPAY_GATEWAY_URL ||
    'http://127.0.0.1:3000'
  ).replace(/\/+$/, '');
  const apiKey =
    process.env.GOPAY_GATEWAY_API_KEY ||
    cupuEnv.GOPAY_GATEWAY_API_KEY ||
    process.env.GOPAY_API_KEY ||
    cupuEnv.GOPAY_API_KEY ||
    gwEnv.API_KEY ||
    '';
  return { baseUrl, apiKey };
}

function loadVars() {
  try {
    return JSON.parse(fs.readFileSync(VARS_PATH, 'utf8'));
  } catch (e) {
    return {};
  }
}

function saveVars(data) {
  const merged = { ...loadVars(), ...data };
  fs.writeFileSync(VARS_PATH, JSON.stringify(merged, null, 2));
  return merged;
}

function getConfiguredAdmins() {
  const v = loadVars();
  const raw = [v.USER_ID, v.ADMIN_ID, v.OWNER_ID, ...(Array.isArray(v.ADMINS) ? v.ADMINS : [])].filter(Boolean);
  return [...new Set(raw.map((id) => Number(id)).filter((n) => !isNaN(n)))];
}

function crc16ccitt(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildDynamicQris(staticQris, amount) {
  let raw = String(staticQris || '').trim();
  if (!raw) throw new Error('Payload QRIS GoPay Merchant belum diatur.');
  if (raw.slice(-8, -4) === '6304') raw = raw.slice(0, -8);
  raw = raw.replace('010211', '010212');
  const amtStr = String(Math.round(Number(amount)));
  const tag54 = `54${String(amtStr.length).padStart(2, '0')}${amtStr}`;
  raw = raw.includes('5802ID') ? raw.replace('5802ID', `${tag54}5802ID`) : raw + tag54;
  return `${raw}6304${crc16ccitt(`${raw}6304`)}`;
}

function getGopayStaticQris() {
  const vars = loadVars();
  if (!vars.QRIS_GOPAY) {
    saveVars({ QRIS_GOPAY: DEFAULT_GOPAY_QRIS });
    return DEFAULT_GOPAY_QRIS;
  }
  return vars.QRIS_GOPAY;
}

function parseGopayNotification(text) {
  const str = String(text || '').trim();
  if (!str) return { valid: false, nominal: 0, reason: 'Teks kosong' };
  if (/transfer\s+keluar|berhasil\s+dikirim|pembayaran\s+ke\s+|penarikan/i.test(str)) {
    return { valid: false, nominal: 0, reason: 'Transaksi keluar diabaikan' };
  }
  const cleaned = str.replace(/([.,]00)(?!\d)/g, '');
  const rpMatch = cleaned.match(/(?:rp|idr)\.?\s*([\d.,]+)/i);
  if (rpMatch && rpMatch[1]) {
    const num = parseInt(rpMatch[1].replace(/[^\d]/g, ''), 10);
    if (!isNaN(num) && num > 0) return { valid: true, nominal: num };
  }
  const numMatch = cleaned.match(/\b(\d{1,3}(?:[.,]\d{3})+|\d{3,9})\b/);
  if (numMatch && numMatch[1]) {
    const num = parseInt(numMatch[1].replace(/[^\d]/g, ''), 10);
    if (!isNaN(num) && num > 0) return { valid: true, nominal: num };
  }
  return { valid: false, nominal: 0, reason: 'Nominal tidak terbaca' };
}

function stopPollingDeposit(depositId) {
  const timer = activePollers.get(depositId);
  if (timer) {
    clearInterval(timer);
    activePollers.delete(depositId);
  }
}

async function createGatewayQrisInvoice({ amount, reference, useUniqueCode = false }) {
  const { baseUrl, apiKey } = getGatewayConfig();
  if (!apiKey) {
    throw new Error('GOPAY_GATEWAY_API_KEY / API_KEY gateway belum ditemukan.');
  }
  const headers = { 'x-api-key': apiKey, 'Content-Type': 'application/json' };
  const payload = {
    amount: Math.round(Number(amount)),
    reference,
    use_unique_code: Boolean(useUniqueCode),
  };
  const resp = await axios.post(`${baseUrl}/api/v1/qris`, payload, { headers, timeout: 15000 });
  const body = resp?.data || {};
  const d = body.data && typeof body.data === 'object' ? body.data : body;

  const qrisId = d.qris_id || d.id || d.qrisId || '';
  const qrString =
    d.qris_code ||
    d.qrisCode ||
    d.qr_string ||
    d.qrString ||
    d.qris_string ||
    d.data ||
    '';
  const qrImageUrl = d.qr_image_url || d.qrImageUrl || d.image_url || '';
  const finalAmount = Number(d.final_amount ?? d.finalAmount ?? d.amount ?? amount) || Math.round(Number(amount));

  if (!qrisId) {
    throw new Error('Respons gateway tidak menyertakan qris_id.');
  }
  if (!qrString && !qrImageUrl) {
    throw new Error('Respons gateway tidak menyertakan string/gambar QRIS.');
  }
  return { qrisId, qrString, qrImageUrl, finalAmount, raw: d };
}

async function checkGatewayQrisStatus(qrisId) {
  const { baseUrl, apiKey } = getGatewayConfig();
  const headers = apiKey ? { 'x-api-key': apiKey } : {};
  const resp = await axios.get(`${baseUrl}/api/v1/qris/${encodeURIComponent(qrisId)}/status`, {
    headers,
    timeout: 10000,
  });
  const body = resp?.data || {};
  const d = body.data && typeof body.data === 'object' ? body.data : body;
  const status = String(d.status ?? body.status ?? '').toUpperCase();
  const paid = Boolean(d.paid ?? body.paid ?? (status === 'PAID' || status === 'SETTLEMENT' || status === 'SUCCESS'));
  return { paid, status, raw: d };
}

async function settlePaidDeposit(bot, depositId, gatewayStatusInfo, logger = console) {
  if (settledDeposits.has(depositId)) return;
  const dep = global.pendingDeposits?.[depositId];
  if (!dep) {
    stopPollingDeposit(depositId);
    return;
  }
  if (dep.status === 'paid') {
    settledDeposits.add(depositId);
    stopPollingDeposit(depositId);
    return;
  }

  settledDeposits.add(depositId);
  dep.method = 'QRIS GoPay Merchant (Otomatis)';
  stopPollingDeposit(depositId);

  const handler = sharedPaymentHandler || global.__handleDanaPayment;
  if (typeof handler === 'function') {
    try {
      const txRef = gatewayStatusInfo?.raw?.trx_id || gatewayStatusInfo?.raw?.trxId || dep.qrisId || depositId;
      await handler(
        bot,
        Number(dep.amount),
        `GoPay Merchant PAID (${dep.qrisId || depositId})`,
        String(txRef)
      );
      dep.status = 'paid';
      delete global.pendingDeposits[depositId];
      db.run('DELETE FROM pending_deposits WHERE unique_code = ?', [depositId], () => {});
      if (dep.userId && dep.qrMessageId) {
        bot.telegram.deleteMessage(dep.userId, dep.qrMessageId).catch(() => {});
      }
    } catch (err) {
      settledDeposits.delete(depositId);
      dep.status = 'pending';
      logger.error(`Gagal memproses saldo PAID untuk ${depositId}:`, err.message);
    }
  } else {
    logger.warn(`Payment handler belum terdaftar saat ${depositId} berstatus PAID.`);
  }
}

function startGatewayStatusPolling(bot, depositId, logger = console) {
  stopPollingDeposit(depositId);
  const pollIntervalMs = 5000;
  const maxDurationMs = 10 * 60 * 1000;
  const startedAt = Date.now();

  const timer = setInterval(async () => {
    try {
      const dep = global.pendingDeposits?.[depositId];
      if (!dep || dep.status !== 'pending' || settledDeposits.has(depositId)) {
        stopPollingDeposit(depositId);
        return;
      }
      if (Date.now() - startedAt > maxDurationMs) {
        dep.status = 'expired';
        delete global.pendingDeposits[depositId];
        stopPollingDeposit(depositId);
        if (dep.userId) {
          bot.telegram.sendMessage(
            dep.userId,
            `⌛ Tagihan QRIS GoPay Merchant (<code>${dep.qrisId || depositId}</code>) telah kedaluwarsa.`,
            { parse_mode: 'HTML' }
          ).catch(() => {});
        }
        return;
      }

      const qrisId = dep.qrisId;
      if (!qrisId) return;
      const st = await checkGatewayQrisStatus(qrisId);
      if (st.paid) {
        await settlePaidDeposit(bot, depositId, st, logger);
      } else if (st.status === 'EXPIRED' || st.status === 'CANCELLED' || st.status === 'FAILED') {
        dep.status = st.status.toLowerCase();
        delete global.pendingDeposits[depositId];
        stopPollingDeposit(depositId);
      }
    } catch (err) {
      logger.warn(`Poll status QRIS ${depositId} gagal sementara: ${err.message}`);
    }
  }, pollIntervalMs);

  activePollers.set(depositId, timer);
}

function registerGopayRoutes(app, botOrGetter, deps) {
  const { handleDanaPaymentIncoming, logger = console } = deps;
  sharedPaymentHandler = handleDanaPaymentIncoming;
  const getBot = () => (typeof botOrGetter === 'function' ? botOrGetter() : botOrGetter);

  app.get('/webhook/gopay', (req, res) => {
    const gw = getGatewayConfig();
    res.json({
      status: 'ok',
      service: 'GoPay Merchant Gateway Integration',
      gatewayUrl: gw.baseUrl,
      apiKeyConfigured: Boolean(gw.apiKey),
    });
  });

  app.post('/webhook/gopay', async (req, res) => {
    try {
      const vars = loadVars();
      const expected = vars.WEBHOOK_SECRET || 'dana877secret';
      const secret = req.query?.secret || req.headers['x-webhook-secret'] || req.body?.secret;
      if (expected && secret !== expected) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }
      const qrisId = req.body?.qris_id || req.body?.id || req.body?.data?.qris_id || req.body?.data?.id || '';
      const status = String(req.body?.status || req.body?.data?.status || '').toUpperCase();
      if (qrisId && (req.body?.paid === true || status === 'PAID' || status === 'PAYMENT.SUCCESS')) {
        const matched = Object.values(global.pendingDeposits || {}).find(
          (d) => d.status === 'pending' && (d.qrisId === qrisId || d.id === qrisId)
        );
        if (matched) {
          await settlePaidDeposit(getBot(), matched.id, { paid: true, status: 'PAID', raw: req.body }, logger);
          return res.json({ success: true, provider: 'gopay_gateway', qrisId, settled: true });
        }
      }
      const rawText = req.body?.text || req.query?.text || req.body?.message || req.body?.notification || '';
      const parsed = parseGopayNotification(rawText);
      if (!parsed.valid) return res.status(200).json({ success: false, ignored: true, reason: parsed.reason });
      for (const dep of Object.values(global.pendingDeposits || {})) {
        if (dep.status === 'pending' && Number(dep.amount) === parsed.nominal) {
          dep.method = 'QRIS GoPay Merchant (Otomatis)';
        }
      }
      const handler = sharedPaymentHandler || global.__handleDanaPayment;
      const result = await handler(getBot(), parsed.nominal, `GoPay Merchant: ${String(rawText).slice(0, 120)}`, 'gopay-' + Date.now());
      return res.json({ success: true, provider: 'gopay_merchant', ...result });
    } catch (err) {
      logger.error('Error webhook GoPay:', err.message);
      return res.status(500).json({ success: false, error: err.message });
    }
  });
}

async function sendGopayInvoice(ctx, baseAmount, insertPendingDeposit, logger = console) {
  const used = new Set(
    Object.values(global.pendingDeposits || {})
      .filter((d) => d.status === 'pending')
      .map((d) => Number(d.amount))
  );
  let code = Math.floor(Math.random() * 90) + 10;
  while (used.has(baseAmount + code)) {
    code = Math.floor(Math.random() * 90) + 10;
  }
  const requestedAmount = baseAmount + code;
  const userId = ctx.from.id;
  const username = ctx.from.username || ctx.from.first_name || 'user';
  const depositId = `topup-${userId}-${Date.now()}`;

  try {
    const gwInvoice = await createGatewayQrisInvoice({
      amount: requestedAmount,
      reference: depositId,
      useUniqueCode: false,
    });
    const finalAmount = gwInvoice.finalAmount || requestedAmount;
    const actualCode = Math.max(0, finalAmount - baseAmount);

    let qrSource = null;
    if (gwInvoice.qrString) {
      qrSource = { source: await QRCode.toBuffer(gwInvoice.qrString, { width: 420, margin: 2 }) };
    } else if (gwInvoice.qrImageUrl) {
      qrSource = gwInvoice.qrImageUrl;
    } else {
      qrSource = { source: await QRCode.toBuffer(buildDynamicQris(getGopayStaticQris(), finalAmount), { width: 420, margin: 2 }) };
    }

    const caption =
      `🟢 <b>QRIS GOPAY MERCHANT (OTOMATIS)</b>\n\n` +
      `💵 Nominal Top Up : <b>Rp${baseAmount.toLocaleString('id-ID')}</b>\n` +
      `🔢 Kode Unik      : <b>${actualCode}</b>\n` +
      `💰 <b>Total Bayar    : Rp${finalAmount.toLocaleString('id-ID')}</b>\n` +
      `⏳ <i>Status pembayaran dicek otomatis setiap 5 detik. Saldo masuk otomatis setelah <b>PAID</b> (berlaku 10 menit).</i>`;

    const sentMsg = await ctx.replyWithPhoto(qrSource, {
      caption,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '❌ Batalkan', callback_data: `cancel_gopay_${depositId}` }]],
      },
    });

    global.pendingDeposits = global.pendingDeposits || {};
    global.pendingDeposits[depositId] = {
      id: depositId,
      qrisId: gwInvoice.qrisId,
      userId,
      username,
      amount: finalAmount,
      originalAmount: baseAmount,
      timestamp: Date.now(),
      status: 'pending',
      method: 'QRIS GoPay Merchant (Otomatis)',
      qrMessageId: sentMsg.message_id,
      createdAt: Date.now(),
    };

    db.run('ALTER TABLE pending_deposits ADD COLUMN qris_id TEXT', () => {
      db.run(
        'INSERT OR REPLACE INTO pending_deposits (unique_code, user_id, username, amount, original_amount, timestamp, status, qr_message_id, qris_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [depositId, userId, username, finalAmount, baseAmount, Date.now(), 'pending', sentMsg.message_id, gwInvoice.qrisId || null],
        () => {}
      );
    });

    startGatewayStatusPolling(ctx.telegram ? { telegram: ctx.telegram } : ctx, depositId, logger);
  } catch (err) {
    logger.error('Gagal membuat QRIS GoPay Gateway:', err.message);
    return ctx.reply(`Gagal membuat QRIS GoPay Merchant: ${err.message}`);
  }
}

function registerGopayBotHandlers(bot, deps) {
  const { adminIds = [], insertPendingDeposit, logger = console } = deps;
  const isAdmin = (id) => [...adminIds, ...getConfiguredAdmins()].includes(Number(id));

  bot.command('setgopay', async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const payload = ctx.message.text.split(/\s+/).slice(1).join('').trim();
    if (!payload || !payload.startsWith('000201')) {
      return ctx.reply('Format: <code>/setgopay STRING_QRIS_STATIS</code>', { parse_mode: 'HTML' });
    }
    saveVars({ QRIS_GOPAY: payload });
    return ctx.reply('Payload QRIS <b>GoPay Merchant</b> tersimpan.', { parse_mode: 'HTML' });
  });

  bot.command('tesgopay', async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const nominal = (ctx.message.text.split(' ')[1] || '').replace(/[^\d]/g, '');
    if (!nominal) return ctx.reply('Format: <code>/tesgopay NOMINAL_UNIK</code>', { parse_mode: 'HTML' });
    const handler = sharedPaymentHandler || global.__handleDanaPayment;
    if (typeof handler === 'function') {
      const res = await handler(bot, Number(nominal), 'Simulasi GoPay Merchant', 'sim-gopay-' + Date.now());
      return ctx.reply(`Simulasi GoPay Rp${Number(nominal).toLocaleString('id-ID')}:\n<code>${JSON.stringify(res)}</code>`, {
        parse_mode: 'HTML',
      });
    }
  });

  bot.action('menu_topup_gopay', async (ctx) => {
    const gopayOn = await new Promise((res) =>
      db.get('SELECT show_gopay_button FROM ui_config WHERE id = 1', (e, r) =>
        res(!e && r && r.show_gopay_button != null ? Number(r.show_gopay_button) === 1 : true)
      )
    );
    if (!gopayOn) {
      return ctx.answerCbQuery('QRIS GoPay Merchant sedang dinonaktifkan admin.', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});
    delete gopayCustomState[ctx.from.id];
    const nominals = [2000, 5000, 10000, 20000, 50000, 100000];
    const rows = [];
    for (let i = 0; i < nominals.length; i += 2) {
      rows.push(
        nominals.slice(i, i + 2).map((n) => ({ text: `Rp${n.toLocaleString('id-ID')}`, callback_data: `gopay_pay_${n}` }))
      );
    }
    rows.push([{ text: '✏️ Nominal Custom', callback_data: 'gopay_custom_nominal' }]);
    rows.push([{ text: '🔙 Kembali', callback_data: 'menu_topup' }]);
    const msg = '🟢 <b>TOP UP VIA QRIS GOPAY MERCHANT (OTOMATIS)</b>\n\nPilih nominal saldo atau klik <b>Nominal Custom</b>:';
    return ctx
      .editMessageText(msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } })
      .catch(() => ctx.reply(msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }));
  });

  bot.action('gopay_custom_nominal', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    gopayCustomState[ctx.from.id] = true;
    return ctx.reply(
      '🟢 <b>QRIS GOPAY MERCHANT (OTOMATIS)</b>\n\nKetik nominal top-up (minimal <b>Rp100</b>):\nContoh: <code>15000</code>',
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '🔙 Batal', callback_data: 'menu_topup_gopay' }]] } }
    );
  });

  bot.action(/^gopay_pay_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery('Membuat QRIS GoPay Merchant...').catch(() => {});
    return sendGopayInvoice(ctx, parseInt(ctx.match[1], 10), insertPendingDeposit, logger);
  });

  bot.on('text', async (ctx, next) => {
    const userId = ctx.from.id;
    const text = ctx.message?.text?.trim();
    if (!gopayCustomState[userId] || !text || text.startsWith('/')) return next();
    const nominal = parseInt(text.replace(/[^\d]/g, ''), 10);
    if (isNaN(nominal) || nominal < 100) {
      return ctx.reply('Nominal tidak valid. Minimal <b>Rp100</b>.', { parse_mode: 'HTML' });
    }
    delete gopayCustomState[userId];
    return sendGopayInvoice(ctx, nominal, insertPendingDeposit, logger);
  });

  bot.action(/^cancel_gopay_(.+)$/, async (ctx) => {
    const depId = ctx.match[1];
    stopPollingDeposit(depId);
    if (global.pendingDeposits && global.pendingDeposits[depId]) {
      delete global.pendingDeposits[depId];
    }
    await ctx.answerCbQuery('Tagihan dibatalkan').catch(() => {});
    return ctx.deleteMessage().catch(() => {});
  });
}

module.exports = {
  buildDynamicQris,
  parseGopayNotification,
  registerGopayRoutes,
  registerGopayBotHandlers,
};
