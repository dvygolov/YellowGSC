#!/usr/bin/env bash
# Переменные окружения для wrangler (деплой YellowGSC). Использование:
#   source tools/cf-env.sh && npx wrangler deploy
#
# Токен — в KeePass: «RefchatSDT/NRD Lazy 1/Cloudflare API token (YellowGSC)»
# (аккаунт Cloudflare, в котором лежит зона mirvo.cc). Если CLOUDFLARE_API_TOKEN уже задан
# (CI, другой машине) — KeePass не трогается.
#
# Мастер-пароль KeePass берётся из $KEEPASSXC_MASTER_PASSWORD, либо из переменной
# MasterPassword в файле скилла keepass (локальная машина), в репозитории его нет.

export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-dc8e445584291517440cde489d7ddbb7}"
export CLOUDFLARE_API_EMAIL="${CLOUDFLARE_API_EMAIL:-scout.simmons9254@hotmail.com}"

[ -n "${CLOUDFLARE_API_TOKEN:-}" ] && return 0 2>/dev/null || [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && exit 0

KPXC_CLI="${KPXC_CLI:-/mnt/d/YandexDisk/Tools/KeePassXC/keepassxc-cli.exe}"
KPXC_DB_WIN="${KPXC_DB_WIN:-D:\\YandexDisk\\Settings\\AgentPass.kdbx}"
KP_ENTRY="${KP_ENTRY:-RefchatSDT/NRD Lazy 1/Cloudflare API token (YellowGSC)}"

if [ -z "${KEEPASSXC_MASTER_PASSWORD:-}" ]; then
  SKILL="${PI_SKILL_KEEPASS:-$HOME/.pi/agent/skills/user/keepass/SKILL.md}"
  KEEPASSXC_MASTER_PASSWORD="$(grep -oP "MasterPassword = '\K[^']+" "$SKILL" 2>/dev/null || true)"
fi
[ -n "$KEEPASSXC_MASTER_PASSWORD" ] || { echo "cf-env: нет мастер-пароля KeePass (KEEPASSXC_MASTER_PASSWORD)" >&2; return 1 2>/dev/null || exit 1; }

tok="$(printf '%s\n' "$KEEPASSXC_MASTER_PASSWORD" | "$KPXC_CLI" show -q -a Password "$KPXC_DB_WIN" "$KP_ENTRY" 2>/dev/null | tr -d '\r\n' | tail -c 80)"
[ -n "$tok" ] || { echo "cf-env: не удалось прочитать токен из KeePass ($KP_ENTRY)" >&2; return 1 2>/dev/null || exit 1; }
export CLOUDFLARE_API_TOKEN="$tok"
unset KEEPASSXC_MASTER_PASSWORD tok
echo "cf-env: CLOUDFLARE_API_TOKEN загружен из KeePass, аккаунт $CLOUDFLARE_ACCOUNT_ID" >&2
