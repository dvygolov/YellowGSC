"""Автоматизация Cloudflare-дашборда в YellowFox-профиле. Запуск Windows-python (venv YellowFox), см. yf.py.
Логин: cf.py <ws> login   — email/пароль берёт из окружения CF_EMAIL / CF_PASS (передавать через WSLENV).
"""
import asyncio, os, sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
from playwright.async_api import async_playwright

async def settle(pg, ms=6000):
    await pg.wait_for_timeout(ms)

async def report(pg, shot=None):
    print('url:', pg.url[:170]); print('title:', await pg.title())
    print('text:', (await pg.inner_text('body'))[:700].replace('\n', ' | '))
    if shot:
        await pg.screenshot(path=shot)

async def main(ws, cmd, *args):
    async with async_playwright() as p:
        b = await p.firefox.connect(ws, timeout=30000)
        ctx = b.contexts[0]
        if cmd == 'login':
            pg = next((x for x in ctx.pages if 'dash.cloudflare.com' in x.url), None) or await ctx.new_page()
            await pg.goto('https://dash.cloudflare.com/login', wait_until='domcontentloaded', timeout=60000)
            await settle(pg, 5000)
            await pg.fill('input[name="email"]', os.environ['CF_EMAIL'])
            await pg.fill('input[name="password"]', os.environ['CF_PASS'])
            await pg.click('button[type="submit"], button:has-text("Sign in")')
            await settle(pg, 12000)
            await report(pg, args[0] if args else None)
        elif cmd == 'goto':
            pg = next((x for x in ctx.pages if args[1] and args[1] in x.url), None) or await ctx.new_page()
            await pg.goto(args[0], wait_until='domcontentloaded', timeout=60000)
            await settle(pg, 8000)
            await report(pg, args[2] if len(args) > 2 else None)
        elif cmd == 'status':
            for i, pg in enumerate(ctx.pages):
                print(i, pg.url[:140], '|', (await pg.title())[:70])
        await b.close()

if __name__ == '__main__':
    asyncio.run(main(*sys.argv[1:]))
