#!/usr/bin/env bash
# Вкладка/кабинет в YellowFox-профиле (обычно «NRD Lazy 1»), из WSL через Windows python.
# Использование:
#   tools/yf.sh status
#   tools/yf.sh goto 'https://www.bing.com/webmasters/home/dashboard' 'bing.com/webmasters'
#   tools/yf.sh eval '() => document.title' 'bing.com/webmasters'
#   tools/yf.sh text 'dash.cloudflare.com'
#
# Новая вкладка делается через window.open — в Camoufox context.new_page() открывает окно.
# WS-эндпоинт и python — в .local/yf.env (не в git); обновить YF_WS после перезапуска профиля.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=/dev/null
source .local/yf.env
: "${YF_WS:?укажите YF_WS в .local/yf.env — см. profile endpoint у YellowFox}"
exec "$YF_PY" 'D:\YandexDisk\Coding\SEO\YellowGSC\tools\cf.py' "$YF_WS" "$@"
