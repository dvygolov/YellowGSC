#!/usr/bin/env bash
# Значение поля из KeePass, без переносов строк (\r\n от Windows-CLI ломает API-ключи).
#   tools/kpx.sh Password 'RefchatSDT/NRD Lazy 1/Bing Webmaster API'
# Мастер-пароль не печатается; значение выводится в stdout — не направлять в логи и чат.
set -euo pipefail
PW="${KEEPASSXC_MASTER_PASSWORD:-$(grep -oP "MasterPassword = '\K[^']+" "$HOME/.pi/agent/skills/user/keepass/SKILL.md" 2>/dev/null || true)}"
[ -n "$PW" ] || { echo "kpx: задайте KEEPASSXC_MASTER_PASSWORD" >&2; exit 1; }
printf '%s\n' "$PW" | /mnt/d/YandexDisk/Tools/KeePassXC/keepassxc-cli.exe show -q -a "${1:?поле}" "${KPXC_DB_WIN:-D:\\YandexDisk\\Settings\\AgentPass.kdbx}" "${2:?запись}" 2>/dev/null | tr -d '\r\n '
