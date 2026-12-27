const axios = require('axios');
const sqlite3 = require('sqlite3').verbose();

const db = new sqlite3.Database('./sellvpn.db');

// ============================================================
// HELPERS
// ============================================================

function validateUsername(username) {
  if (typeof username !== 'string' || !username.trim() || /\s/.test(username) || /[^a-zA-Z0-9]/.test(username)) {
    return '❌ Username tidak valid. Mohon gunakan hanya huruf dan angka tanpa spasi.';
  }
  if (username.length > 32) {
    return '❌ Username maksimal 32 karakter.';
  }
  return null;
}

function normalizeBase64(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4;
  return pad ? b64 + '='.repeat(4 - pad) : b64;
}

/**
 * Ganti host/sni/authority di link config supaya pakai domain dari DB bot.
 */
function overrideLinkDomain(link, newDomain) {
  if (!link || typeof link !== 'string' || !newDomain) return link;

  const trimmedLink = link.trim();
  const targetDomain = String(newDomain).trim();
  if (!trimmedLink || !targetDomain) return link;

  // ---------- VMess: base64 JSON ----------
  if (trimmedLink.startsWith('vmess://')) {
    try {
      const hashIdx = trimmedLink.indexOf('#');
      const body = hashIdx === -1 ? trimmedLink.slice(8) : trimmedLink.slice(8, hashIdx);
      const frag = hashIdx === -1 ? '' : trimmedLink.slice(hashIdx);

      const decoded = Buffer.from(normalizeBase64(body), 'base64').toString('utf8');
      const obj = JSON.parse(decoded);

      if (obj && typeof obj === 'object') {
        if (obj.add)  obj.add  = targetDomain;
        if (obj.host) obj.host = targetDomain;
        if (obj.sni)  obj.sni  = targetDomain;
      }

      const enc = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
      return `vmess://${enc}${frag}`;
    } catch (_) {
      return link;
    }
  }

  // ---------- Format URL biasa (VLESS, Trojan, SS) ----------
  try {
    const hashIdx = trimmedLink.indexOf('#');
    const withoutHash = hashIdx === -1 ? trimmedLink : trimmedLink.slice(0, hashIdx);
    const frag = hashIdx === -1 ? '' : trimmedLink.slice(hashIdx);

    const parsed = new URL(withoutHash);
    if (parsed.hostname) {
      parsed.hostname = targetDomain;
    }

    for (const key of ['host', 'sni', 'peer', 'serverName', 'authority']) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, targetDomain);
      }
    }

    return `${parsed.toString()}${frag}`;
  } catch (_) {
    const hashIdx = trimmedLink.indexOf('#');
    const main = hashIdx === -1 ? trimmedLink : trimmedLink.slice(0, hashIdx);
    const frag = hashIdx === -1 ? '' : trimmedLink.slice(hashIdx);

    let out = main;
    out = out.replace(/(@)([^:@\/?#]+)(:\d+)?/, (_, at, _host, port = '') => `${at}${targetDomain}${port}`);
    out = out.replace(/([?&](?:host|sni|peer|serverName|authority)=)([^&#]+)/g, `$1${targetDomain}`);

    return out + frag;
  }
}

/**
 * Turunkan link transport baru (HTTPUpgrade / XHTTP) dari link WS TLS dasar
 * jika API server belum mengirim field link khusus tersebut.
 */
function deriveTransportLink(baseLink, { netType, path, mode, tagSuffix }) {
  if (!baseLink || typeof baseLink !== 'string') return '';
  const trimmed = baseLink.trim();

  // VMess JSON
  if (trimmed.startsWith('vmess://')) {
    try {
      const hashIdx = trimmed.indexOf('#');
      const body = hashIdx === -1 ? trimmed.slice(8) : trimmed.slice(8, hashIdx);
      const decoded = Buffer.from(normalizeBase64(body), 'base64').toString('utf8');
      const obj = JSON.parse(decoded);

      obj.net = netType;
      if (path) obj.path = path;
      if (mode) obj.mode = mode;
      if (obj.ps && tagSuffix) {
        obj.ps = obj.ps.replace(/-(WS-TLS|WS|TLS|GRPC|NON-?TLS|HTTP).*$/i, '') + tagSuffix;
      }

      const enc = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
      return `vmess://${enc}`;
    } catch (_) {
      return '';
    }
  }

  // Standard URI (VLESS, Trojan, SS)
  try {
    const hashIdx = trimmed.indexOf('#');
    const withoutHash = hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx);
    const rawFrag = hashIdx === -1 ? '' : trimmed.slice(hashIdx + 1);

    const parsed = new URL(withoutHash);
    parsed.searchParams.set('type', netType);
    if (path) parsed.searchParams.set('path', path);
    if (mode) parsed.searchParams.set('mode', mode);

    const baseTag = rawFrag
      ? decodeURIComponent(rawFrag).replace(/-(WS-TLS|WS|TLS|GRPC|NON-?TLS|HTTP)$/i, '')
      : 'VPN';
    const finalTag = tagSuffix ? `${baseTag}${tagSuffix}` : baseTag;

    return `${parsed.toString()}#${finalTag}`;
  } catch (_) {
    return '';
  }
}

function buildLinkBlock(title, link) {
  if (!link) return '';
  return `🫧*${title}:*\n\`\`\`\n${link}\n\`\`\`\n`;
}

function formatQuota(quota) {
  if (quota === undefined || quota === null) return 'Unlimited';
  const str = String(quota).trim();
  if (!str || str === '0' || str === '0 GB' || str.toLowerCase() === 'unlimited') {
    return 'Unlimited';
  }
  return /^\d+$/.test(str) ? `${str} GB` : str;
}

function formatIpLimit(ipLimit) {
  if (ipLimit === undefined || ipLimit === null) return 'Unlimited IP';
  const str = String(ipLimit).trim();
  if (!str || str === '0' || str.toLowerCase() === 'unlimited') {
    return 'Unlimited IP';
  }
  return /ip$/i.test(str) ? str : `${str} IP`;
}

function getServerById(serverId) {
  return new Promise((resolve) => {
    if (!serverId) return resolve(null);
    db.get('SELECT * FROM Server WHERE id = ?', [serverId], (err, server) => {
      if (err) {
        console.error('Error fetching server:', err.message);
        return resolve(null);
      }
      resolve(server || null);
    });
  });
}

function buildQuery(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && String(v) !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

async function callApi(apiHost, apiPort, path, params) {
  const cleanHost = String(apiHost).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const cleanPath = String(path).replace(/^\/+/, '');
  const query = buildQuery(params);
  const url = `http://${cleanHost}:${apiPort}/${cleanPath}${query ? `?${query}` : ''}`;

  const response = await axios.get(url, { timeout: 30000 });
  return response.data;
}

function buildXrayMessage({ title, domain, domainCfLine, data, extraFields, links, saveFilePrefix }) {
  const linkBlocks = links
    .map(({ label, link }) => buildLinkBlock(label, link))
    .join('');

  return `
──────────────────────
            *✨${title}✨*
──────────────────────
*Username* : \`${data.username}\`
*Domain* : \`${domain}\`
${domainCfLine}*Port TLS* : \`443,8443\`
*Port HTTP*: \`80,8080,2086,8880\`
*UUID* : \`${data.uuid}\`
${extraFields}──────────────────────
${linkBlocks}──────────────────────
🫧*Save Account*: [Click Link](https://${domain}:81/${saveFilePrefix}-${data.username}.txt)
──────────────────────
🚀*Quota*: \`${formatQuota(data.quota)}\`
🌤*IP Limit*: \`${formatIpLimit(data.ip_limit)}\`
⏳*Expired*: \`${data.expired}\`
──────────────────────
✨ Selamat menggunakan layanan kami! ✨`;
}

// ============================================================
// ACCOUNT TYPE CONFIG
// ============================================================

const TYPES = {
  noobz: {
    label: 'NoobzVPN',
    paths: { trial: 'trialnoobz', create: 'createnoobz' },
    params: (ctx) => ({
      user: ctx.username,
      password: ctx.password,
      exp: ctx.exp,
      quota: ctx.quota,
      iplimit: ctx.iplimit,
    }),
    buildMessage: ({ domain, domainCfLine }, d) => `
──────────────────────
              *✨NOOBZVPN ACCOUNT✨*
──────────────────────
*Domain* : \`${domain}\`
${domainCfLine}*Username* : \`${d.username}\`
*Password* : \`${d.password}\`
*Port TCP* : \`8585\`
*Quota* : \`${d.quota === '0 GB' ? 'Unlimited' : d.quota}\`
*Device Limit*: \`${formatIpLimit(d.ip_limit)}\`
*Expired* : \`${d.expired}\`
──────────────────────
🫧*Payload*:
\`GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]\`
──────────────────────
🫧*Save Account*: [Click Link](https://${domain}:81/noobz-${d.username}.txt)
──────────────────────
✨ Selamat menggunakan layanan kami! ✨`,
  },
  ssh: {
    label: 'SSH',
    paths: { trial: 'trialssh', create: 'createssh' },
    params: (ctx) => ({
      user: ctx.username,
      password: ctx.password,
      exp: ctx.exp,
      iplimit: ctx.iplimit,
    }),
    buildMessage: ({ domain, domainCfLine }, d) => `
──────────────────────
                 *✨SSH ACCOUNT✨*
──────────────────────
*Domain* : \`${domain}\`
${domainCfLine}*Nameserver*: \`${d.ns_domain}\`
*Username* : \`${d.username}\`
*Password* : \`${d.password}\`
*Port TLS* : \`443,8443\`
*Port HTTP*: \`80,8080,2086,8880\`
*OpenSSH* : \`22\`
*UdpSSH* : \`1-65535\`
*DNS* : \`53,2222\`
*Dropbear* : \`109,110\`
*BadVPN UDP*: \`7300\`
*Pub Key* : \`${d.pubkey}\`
───────────────────────
🫧*HTTP CUSTOM*
\`${domain}:80@${d.username}:${d.password}\`
───────────────────────
🫧*Payload*:
\`GET /cdn-cgi/trace HTTP/1.1[crlf]Host: Bug_Kalian[crlf][crlf]GET-RAY / HTTP/1.1[crlf]Host: [host][crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf]Upgrade: websocket[crlf][crlf]\`
──────────────────────
🫧*Save Account*: [Click Link](https://${domain}:81/ssh-${d.username}.txt)
──────────────────────
📅*IP Limit*: \`${formatIpLimit(d.ip_limit)}\`
⏳*Expired*: \`${d.expired}\`
──────────────────────
✨ Selamat menggunakan layanan kami! ✨`,
  },

  vmess: {
    label: 'VMess',
    paths: { trial: 'trialvmess', create: 'createvmess' },
    params: (ctx) => ({
      user: ctx.username,
      exp: ctx.exp,
      quota: ctx.quota,
      iplimit: ctx.iplimit,
    }),
    buildMessage: ({ domain, domainCfLine }, d) => {
      const rawHu = d.vmess_hu_link || d.vmess_httpupgrade_link || deriveTransportLink(d.vmess_tls_link, {
        netType: 'httpupgrade',
        path: '/vmess-hu',
        tagSuffix: '-HU-TLS',
      });
      const rawXhttp = d.vmess_xhttp_link || d.vmess_splithttp_link || deriveTransportLink(d.vmess_tls_link, {
        netType: 'xhttp',
        path: '/vmess-xhttp',
        mode: 'auto',
        tagSuffix: '-XHTTP-TLS',
      });

      return buildXrayMessage({
        title: 'VMESS ACCOUNT',
        domain,
        domainCfLine,
        data: d,
        saveFilePrefix: 'vmess',
        extraFields: `*Alter ID* : \`0\`\n*Security* : \`Auto\`\n*Path WS* : \`/vmess\`\n*Path HU* : \`/vmess-hu\`\n*Path XHTTP*: \`/vmess-xhttp\`\n*Path gRPC* : \`vmess-grpc\`\n`,
        links: [
          { label: 'URL WebSocket (TLS)', link: overrideLinkDomain(d.vmess_tls_link, domain) },
          { label: 'URL WebSocket (HTTP)', link: overrideLinkDomain(d.vmess_nontls_link, domain) },
          { label: 'URL HTTPUpgrade (TLS)', link: overrideLinkDomain(rawHu, domain) },
          { label: 'URL XHTTP / SplitHTTP (TLS)', link: overrideLinkDomain(rawXhttp, domain) },
          { label: 'URL gRPC (TLS)', link: overrideLinkDomain(d.vmess_grpc_link, domain) },
        ],
      });
    },
  },

  vless: {
    label: 'VLESS',
    paths: { trial: 'trialvless', create: 'createvless' },
    params: (ctx) => ({
      user: ctx.username,
      exp: ctx.exp,
      quota: ctx.quota,
      iplimit: ctx.iplimit,
    }),
    buildMessage: ({ domain, domainCfLine }, d) => {
      const rawHu = d.vless_hu_link || d.vless_httpupgrade_link || deriveTransportLink(d.vless_tls_link, {
        netType: 'httpupgrade',
        path: '/vless-hu',
        tagSuffix: '-HU-TLS',
      });
      const rawXhttp = d.vless_xhttp_link || d.vless_splithttp_link || deriveTransportLink(d.vless_tls_link, {
        netType: 'xhttp',
        path: '/vless-xhttp',
        mode: 'auto',
        tagSuffix: '-XHTTP-TLS',
      });

      return buildXrayMessage({
        title: 'VLESS ACCOUNT',
        domain,
        domainCfLine,
        data: d,
        saveFilePrefix: 'vless',
        extraFields: `*Path WS* : \`/vless\`\n*Path HU* : \`/vless-hu\`\n*Path XHTTP*: \`/vless-xhttp\`\n*Path gRPC* : \`vless-grpc\`\n`,
        links: [
          { label: 'URL WebSocket (TLS)', link: overrideLinkDomain(d.vless_tls_link, domain) },
          { label: 'URL WebSocket (HTTP)', link: overrideLinkDomain(d.vless_nontls_link, domain) },
          { label: 'URL HTTPUpgrade (TLS)', link: overrideLinkDomain(rawHu, domain) },
          { label: 'URL XHTTP / SplitHTTP (TLS)', link: overrideLinkDomain(rawXhttp, domain) },
          { label: 'URL gRPC (TLS)', link: overrideLinkDomain(d.vless_grpc_link, domain) },
        ],
      });
    },
  },

  trojan: {
    label: 'Trojan',
    paths: { trial: 'trialtrojan', create: 'createtrojan' },
    params: (ctx) => ({
      user: ctx.username,
      exp: ctx.exp,
      quota: ctx.quota,
      iplimit: ctx.iplimit,
    }),
    buildMessage: ({ domain, domainCfLine }, d) => {
      const rawHu = d.trojan_hu_link || d.trojan_httpupgrade_link || deriveTransportLink(d.trojan_tls_link, {
        netType: 'httpupgrade',
        path: '/trojan-hu',
        tagSuffix: '-HU-TLS',
      });
      const rawXhttp = d.trojan_xhttp_link || d.trojan_splithttp_link || deriveTransportLink(d.trojan_tls_link, {
        netType: 'xhttp',
        path: '/trojan-xhttp',
        mode: 'auto',
        tagSuffix: '-XHTTP-TLS',
      });

      const links = [
        { label: 'URL WebSocket (TLS)', link: overrideLinkDomain(d.trojan_tls_link, domain) },
        ...(d.trojan_nontls_link
          ? [{ label: 'URL WebSocket (HTTP)', link: overrideLinkDomain(d.trojan_nontls_link, domain) }]
          : []),
        { label: 'URL HTTPUpgrade (TLS)', link: overrideLinkDomain(rawHu, domain) },
        { label: 'URL XHTTP / SplitHTTP (TLS)', link: overrideLinkDomain(rawXhttp, domain) },
        { label: 'URL gRPC (TLS)', link: overrideLinkDomain(d.trojan_grpc_link, domain) },
      ];

      return buildXrayMessage({
        title: 'TROJAN ACCOUNT',
        domain,
        domainCfLine,
        data: d,
        saveFilePrefix: 'trojan',
        extraFields: `*Path WS* : \`/trojan\`\n*Path HU* : \`/trojan-hu\`\n*Path XHTTP*: \`/trojan-xhttp\`\n*Path gRPC* : \`trojan-grpc\`\n`,
        links,
      });
    },
  },
};

// ============================================================
// CORE DISPATCHER
// ============================================================

async function createAccount(type, isTrial, ctx) {
  const cfg = TYPES[type];
  if (!cfg) return '❌ Tipe akun tidak dikenal.';

  const invalid = validateUsername(ctx.username);
  if (invalid) return invalid;

  const server = await getServerById(ctx.serverId);
  if (!server) return '❌ Gagal: Server tidak ditemukan. Silakan coba lagi.';

  const domain       = String(server.domain || '').trim();
  if (!domain) return '❌ Gagal: Domain server belum dikonfigurasi.';

  const domainCf     = String(server.domain_cf || '').trim();
  const domainCfLine = domainCf ? `*CloudFront* : \`${domainCf}\`\n` : '';
  const apiHost      = String(server.domain_ip || '').trim() || domain;
  const apiPort      = server.api_port || 5888;
  const auth         = server.auth;

  const path = isTrial ? cfg.paths.trial : cfg.paths.create;
  const params = { ...cfg.params(ctx), auth };

  console.log(`Creating ${cfg.label} account for ${ctx.username} (trial=${isTrial}) on server ${ctx.serverId} via ${apiHost}:${apiPort}`);

  try {
    const resp = await callApi(apiHost, apiPort, path, params);

    if (resp && resp.status === 'success' && resp.data) {
      console.log(`${cfg.label} account created successfully`);
      return cfg.buildMessage({ domain, domainCf, domainCfLine }, resp.data);
    }

    console.log(`Error creating ${cfg.label} account:`, resp && resp.message);
    return `❌ Gagal: ${(resp && resp.message) || 'Unknown error'}`;
  } catch (error) {
    console.error(`Error saat membuat ${cfg.label}:`, error.message || error);
    return `❌ Gagal membuat ${cfg.label}. Silakan coba lagi nanti.`;
  }
}

// ============================================================
// PUBLIC API
// ============================================================

function trialssh(username, password, exp, iplimit, serverId) {
  return createAccount('ssh', true, { username, password, exp, iplimit, serverId });
}
function createssh(username, password, exp, iplimit, serverId) {
  return createAccount('ssh', false, { username, password, exp, iplimit, serverId });
}

function trialvmess(username, exp, quota, iplimit, serverId) {
  return createAccount('vmess', true, { username, exp, quota, iplimit, serverId });
}
function createvmess(username, exp, quota, iplimit, serverId) {
  return createAccount('vmess', false, { username, exp, quota, iplimit, serverId });
}

function trialvless(username, exp, quota, iplimit, serverId) {
  return createAccount('vless', true, { username, exp, quota, iplimit, serverId });
}
function createvless(username, exp, quota, iplimit, serverId) {
  return createAccount('vless', false, { username, exp, quota, iplimit, serverId });
}

function trialtrojan(username, exp, quota, iplimit, serverId) {
  return createAccount('trojan', true, { username, exp, quota, iplimit, serverId });
}
function createtrojan(username, exp, quota, iplimit, serverId) {
  return createAccount('trojan', false, { username, exp, quota, iplimit, serverId });
}


function trialnoobz(username, password, exp, quota, iplimit, serverId) {
  return createAccount('noobz', true, { username, password, exp, quota, iplimit, serverId });
}
function createnoobz(username, password, exp, quota, iplimit, serverId) {
  return createAccount('noobz', false, { username, password, exp, quota, iplimit, serverId });
}
function buildAccountMessage(type, server, d) {
  const cfg = TYPES[type];
  if (!cfg) return '';
  const domain = server.domain;
  const domainCf = (server.domain_cf || '').trim();
  const domainCfLine = domainCf ? `*CloudFront* : \`${domainCf}\`\n` : '';
  return cfg.buildMessage({ domain, domainCf, domainCfLine }, d);
}
module.exports = {
  buildAccountMessage,
  trialnoobz,
  createnoobz,
  trialssh, trialvmess, trialvless, trialtrojan,
  createssh, createvmess, createvless, createtrojan,
};
