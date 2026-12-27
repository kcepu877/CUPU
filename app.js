const { evaluateMonthlyResellers } = require('./src/resellerCycle');
const express = require('express');
const { Telegraf } = require('telegraf');
const { BOT_TOKEN, port, logger, userState, DANA_WEBHOOK_SECRET } = require('./src/config');
const { applySafetyWrappers } = require('./src/utils');
const { getUserRestriction, touchUserActivity, runAutoKickInactiveUsers } = require('./modules/adminAccounts');
const { registerMenu } = require('./src/menu');
const { registerVpnService } = require('./src/vpnService');
const { registerSewaScript } = require('./src/sewaScript');
const {
  registerTopup,
  loadPendingDepositsFromDb,
  checkQRISStatus,
  handleDanaPaymentIncoming,
  handleDepositState,
} = require('./src/topup');
const { registerAdminMenu } = require('./src/adminMenu');
const { registerAdminSystem } = require('./src/adminSystem');
const { registerGopayRoutes, registerGopayBotHandlers } = require('./src/gopay');
const {
  registerAdminServer,
  handleEditHarga,
  handleEditBatasCreateAkun,
  handleEditTotalCreateAkun,
  handleEditiplimit,
  handleEditQuota,
  handleEditAuth,
  handleEditDomain,
  handleEditNama,
} = require('./src/adminServer');
const {
  registerAdminUser,
  sendPaginatedUserSaldo,
  sendPaginatedResellerList,
  showUnlimitedTrialPage,
  downgradeInactiveResellers,
} = require('./src/adminUser');

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const bot = new Telegraf(BOT_TOKEN);
bot.use(async (ctx, next) => {
  if (ctx.chat && ctx.chat.type !== 'private') {
    if (ctx.callbackQuery) await ctx.answerCbQuery('Gunakan bot di chat pribadi.').catch(() => {});
    return;
  }
  return next();
});

// Pasang proteksi anti-crash sebelum mendaftarkan seluruh handler
applySafetyWrappers(bot);
loadPendingDepositsFromDb();

// Daftarkan seluruh modul fitur
registerMenu(bot);
registerVpnService(bot);
registerSewaScript(bot);
registerTopup(bot);
registerGopayBotHandlers(bot, { logger });
registerAdminMenu(bot);
registerAdminSystem(bot);
registerAdminServer(bot);
registerAdminUser(bot);

// Webhook penerima notifikasi QRIS Bisnis DANA (dari MacroDroid / AutoNotification Android)
registerGopayRoutes(app, bot, { handleDanaPaymentIncoming, logger });
app.post('/webhook/dana', async (req, res) => {
  try {
    const token = req.headers['x-webhook-secret'] || req.query.secret || req.body?.secret;
    if (DANA_WEBHOOK_SECRET && token !== DANA_WEBHOOK_SECRET) {
      logger.warn(`⚠️ Webhook DANA ditolak (token salah) dari IP ${req.ip}`);
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    logger.info(`🌐 Webhook DANA hit dari ${req.ip} | body=${JSON.stringify(req.body)} | query=${JSON.stringify(req.query)}`);
    const rawText = req.body?.text || req.query?.text || req.body?.message || req.body?.notification || req.body?.title || '';
    const amountInput = req.body?.amount ?? rawText;
    const txRef = req.body?.tx_id || req.body?.id || '';

    const result = await handleDanaPaymentIncoming(bot, amountInput, String(rawText), String(txRef));
    return res.json({ success: true, ...result });
  } catch (err) {
    logger.error('❌ Error webhook /webhook/dana:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/webhook/dana', (req, res) => {
  res.json({ status: 'ok', service: 'QRIS Bisnis DANA Webhook Listener' });
});

// Router fallback untuk tombol keypad angka/huruf & paginasi
bot.on('callback_query', async (ctx) => {
  const userId = ctx.from.id;
  const data = ctx.callbackQuery.data;
  const userStateData = userState[userId] || userState[ctx.chat.id];

  await ctx.answerCbQuery();

  if (data.startsWith('listsaldo_')) {
    const page = parseInt(data.split('_')[1], 10);
    return sendPaginatedUserSaldo(bot, ctx, page, true);
  }

  if (data.startsWith('listreseller_')) {
    const parts = data.split('_');
    let page = parseInt(parts[2], 10);
    page = parts[1] === 'next' ? page + 1 : Math.max(1, page - 1);
    return sendPaginatedResellerList(bot, ctx, page, ctx.callbackQuery.message.message_id);
  }

  if (data.startsWith('listunlimitedtrial_')) {
    const parts = data.split('_');
    let page = parseInt(parts[2], 10);
    page = parts[1] === 'next' ? page + 1 : Math.max(1, page - 1);
    return showUnlimitedTrialPage(bot, ctx, page, ctx.callbackQuery.message.message_id);
  }

  if (userStateData) {
    const isNumericInput = !isNaN(parseInt(data, 10)) || data === 'delete' || data === 'confirm';
    const isAlphaNumericInput = /^[a-zA-Z0-9.-]+$/.test(data) || data === 'delete' || data === 'confirm';

    if (global.depositState?.[userId]?.action === 'request_amount_dana' && isNumericInput) {
      return handleDepositState(ctx, userId, data);
    }

    switch (userStateData.step) {
      case 'edit_batas_create_akun':
        if (isNumericInput) await handleEditBatasCreateAkun(ctx, userStateData, data);
        break;
      case 'edit_limit_ip':
        if (isNumericInput) await handleEditiplimit(ctx, userStateData, data);
        break;
      case 'edit_quota':
        if (isNumericInput) await handleEditQuota(ctx, userStateData, data);
        break;
      case 'edit_auth':
        if (isAlphaNumericInput) await handleEditAuth(ctx, userStateData, data);
        break;
      case 'edit_domain':
        if (isAlphaNumericInput) await handleEditDomain(ctx, userStateData, data);
        break;
      case 'edit_harga':
        if (isNumericInput) await handleEditHarga(ctx, userStateData, data);
        break;
      case 'edit_nama':
        if (isAlphaNumericInput) await handleEditNama(ctx, userStateData, data);
        break;
      case 'edit_total_create_akun':
        if (isNumericInput) await handleEditTotalCreateAkun(ctx, userStateData, data);
        break;
      default:
        logger.warn(`Unhandled callback_query: ${data} for step: ${userStateData.step}`);
        break;
    }
  }
});

// Interval pembersihan expired QRIS (10 menit) & polling opsional DANA_MUTASI_URL
setInterval(() => checkQRISStatus(bot), 10000);

app.listen(port, '0.0.0.0')
  .on('listening', () => {
    logger.info(`Express server listening on 0.0.0.0:${port}`);
    bot.launch()
      .then(() => {
        logger.info('Bot launched');
        setInterval(() => {
          logger.info('🔁 Menjalankan pengecekan downgrade reseller...');
          downgradeInactiveResellers(bot);
          if (typeof db !== 'undefined' && typeof adminIds !== 'undefined') evaluateMonthlyResellers(bot, db, adminIds);
        }, 6 * 60 * 60 * 1000);
      })
      .catch((err) => logger.error('Bot failed to launch:', err));
  })
  .on('error', (err) => {
    logger.error('Express failed to start:', err.message);
    bot.launch().catch((e) => logger.error('Bot fallback launch error:', e.message));
  });

setInterval(() => { runAutoKickInactiveUsers().catch(() => {}); }, 60 * 60 * 1000);
setTimeout(() => { runAutoKickInactiveUsers().catch(() => {}); }, 15000);
