#!/bin/bash

BOT_DIR="/root/CUPU"
VARS_FILE="$BOT_DIR/.vars.json"
TMP_DIR="/tmp/cupu_backup_work"
REPO_DIR="/tmp/cupu_github_repo"

GITHUB_USER="kcepu877"
GITHUB_REPO="izin"
GITHUB_SUBDIR="backups/bot"
GITHUB_BRANCH="main"

if [ ! -f "$VARS_FILE" ]; then
    echo "Error: $VARS_FILE tidak ditemukan!"
    exit 1
fi

BOT_TOKEN=$(node -e "const v=require('$VARS_FILE'); console.log(v.BOT_TOKEN || '')")
GITHUB_TOKEN=$(node -e "const v=require('$VARS_FILE'); console.log(v.GITHUB_TOKEN || '')")
ADMIN_IDS=$(node -e "
  const v=require('$VARS_FILE');
  const list = String(v.USER_ID || '').split(/[\s,]+/).filter(Boolean);
  console.log(list.join(' '));
")

if [ -z "$BOT_TOKEN" ] || [ -z "$ADMIN_IDS" ] || [ -z "$GITHUB_TOKEN" ]; then
    echo "Error: BOT_TOKEN, USER_ID, atau GITHUB_TOKEN belum lengkap di .vars.json"
    exit 1
fi

TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_ID="CUPU_${TIMESTAMP}"
ZIP_NAME="${BACKUP_ID}.zip"
ZIP_PASS=$(tr -dc 'A-Za-z0-9@#%' </dev/urandom | head -c 12)

rm -rf "$TMP_DIR" "$REPO_DIR"
mkdir -p "$TMP_DIR"

if [ -f "$BOT_DIR/sellvpn.db" ]; then
    if command -v sqlite3 >/dev/null 2>&1; then
        sqlite3 "$BOT_DIR/sellvpn.db" ".backup '$TMP_DIR/sellvpn.db'"
    else
        cp "$BOT_DIR/sellvpn.db" "$TMP_DIR/sellvpn.db"
    fi
fi

if [ -f "$BOT_DIR/gateway.db" ]; then
    if command -v sqlite3 >/dev/null 2>&1; then
        sqlite3 "$BOT_DIR/gateway.db" ".backup '$TMP_DIR/gateway.db'"
    else
        cp "$BOT_DIR/gateway.db" "$TMP_DIR/gateway.db"
    fi
fi

cp "$VARS_FILE" "$TMP_DIR/.vars.json"

cd "$TMP_DIR" || exit 1
zip -P "$ZIP_PASS" -r "$TMP_DIR/$ZIP_NAME" ./* .vars.json >/dev/null 2>&1

if [ ! -f "$TMP_DIR/$ZIP_NAME" ]; then
    echo "Gagal membuat file ZIP!"
    exit 1
fi

git clone --depth 1 -b "$GITHUB_BRANCH" "https://${GITHUB_USER}:${GITHUB_TOKEN}@github.com/${GITHUB_USER}/${GITHUB_REPO}.git" "$REPO_DIR" >/dev/null 2>&1

if [ ! -d "$REPO_DIR/.git" ]; then
    echo "Error: Gagal clone repository ${GITHUB_USER}/${GITHUB_REPO}"
    rm -rf "$TMP_DIR" "$REPO_DIR"
    exit 1
fi

cd "$REPO_DIR" || exit 1
git config user.name "CUPU-AutoBackup"
git config user.email "backup@cupu.local"

mkdir -p "$GITHUB_SUBDIR"
cp "$TMP_DIR/$ZIP_NAME" "$GITHUB_SUBDIR/$ZIP_NAME"
echo "$ZIP_NAME" > "$GITHUB_SUBDIR/latest.txt"

git add "$GITHUB_SUBDIR/$ZIP_NAME" "$GITHUB_SUBDIR/latest.txt"
git commit -m "Backup bot CUPU: $BACKUP_ID" >/dev/null 2>&1

if git push origin "$GITHUB_BRANCH" >/dev/null 2>&1; then
    STATUS_GH="✅ Sukses (\`${GITHUB_USER}/${GITHUB_REPO}/${GITHUB_SUBDIR}/${ZIP_NAME}\`)"
else
    STATUS_GH="❌ Gagal push ke GitHub (Cek classic token)"
fi

FILE_SIZE=$(du -h "$TMP_DIR/$ZIP_NAME" | cut -f1)

PESAN="🔐 *BACKUP DATABASE BOT CUPU*
━━━━━━━━━━━━━━━━━━━━
🆔 *Backup ID:* \`${BACKUP_ID}\`
📦 *File:* \`${ZIP_NAME}\` (${FILE_SIZE})
🔑 *Password ZIP:* \`${ZIP_PASS}\`
☁️ *GitHub:* ${STATUS_GH}
🕒 *Waktu:* $(date '+%d-%m-%Y %H:%M:%S WIB')
━━━━━━━━━━━━━━━━━━━━
_Perintah Restore:_
\`/restore ${BACKUP_ID} ${ZIP_PASS}\`"

for ADMIN in $ADMIN_IDS; do
    curl -s -X POST "https://api.telegram.org/bot${BOT_TOKEN}/sendMessage" \
        -d chat_id="$ADMIN" \
        -d parse_mode="Markdown" \
        -d text="$PESAN" >/dev/null 2>&1
done

rm -rf "$TMP_DIR" "$REPO_DIR"
echo "Backup selesai: $ZIP_NAME"
