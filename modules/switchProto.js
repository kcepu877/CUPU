const axios = require('axios');
const { db } = require('../src/config');
const { buildAccountMessage } = require('./create');

async function switchProtocol({ username, password, fromProto, toProto, serverId }) {
  return new Promise((resolve) => {
    db.get('SELECT * FROM Server WHERE id = ?', [serverId], async (err, server) => {
      if (err || !server) {
        return resolve('❌ Gagal: Server tidak ditemukan. Silakan coba lagi.');
      }

      const domain = server.domain;
      const auth = server.auth;
      const passParam = password ? `&password=${encodeURIComponent(password)}` : '';
      const url = `http://${domain}:5888/switchproto?user=${encodeURIComponent(username)}&from=${fromProto}&to=${toProto}${passParam}&auth=${auth}`;

      try {
        const response = await axios.get(url, { timeout: 25000 });
        if (!response.data || response.data.status !== 'success') {
          return resolve(`❌ Gagal: ${(response.data && response.data.message) || 'Tidak dapat memindahkan protokol.'}`);
        }

        const d = response.data.data || {};
        const header =
          `🔄 *GANTI PROTOKOL BERHASIL*\n` +
          `_${fromProto.toUpperCase()} ➡️ ${toProto.toUpperCase()}_`;

        const detailBody = buildAccountMessage(toProto, server, d);
        return resolve(`${header}${detailBody}`);
      } catch (error) {
        const errMsg = error?.response?.data?.message || error.message || 'Gagal menghubungi server.';
        return resolve(`❌ Gagal ganti protokol: ${errMsg}`);
      }
    });
  });
}

module.exports = { switchProtocol };
