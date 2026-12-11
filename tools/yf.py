"""Помощник для управления вкладкой YellowFox-профиля из WSL: запускается Windows-python (venv YellowFox),
т.к. Playwright-эндпоинт Camoufox слушает только [::1] на стороне Windows.

  python.exe tools\\yf.py <ws-endpoint> status
  python.exe tools\\yf.py <ws-endpoint> shot <out.png> [urlSubstring]
"""
import asyncio, json, sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
from playwright.async_api import async_playwright

async def main(ws, cmd, *args):
    async with async_playwright() as p:
        b = await p.firefox.connect(ws, timeout=30000)
        ctx = b.contexts[0]
        if cmd == 'status':
            for i, pg in enumerate(ctx.pages):
                print(i, pg.url[:140], '|', (await pg.title())[:70])
        elif cmd == 'goto':
            url, sub = args[0], (args[1] if len(args) > 1 else '')
            pg = next((x for x in ctx.pages if sub and sub in x.url), None)
            if pg is None:
                pg = await ctx.new_page()
            await pg.goto(url, wait_until='domcontentloaded', timeout=60000)
            await pg.wait_for_timeout(6000)
            print('url:', pg.url[:160]); print('title:', await pg.title())
            print('text:', (await pg.inner_text('body'))[:600].replace('\n', ' | '))
            if len(args) > 2:
                await pg.screenshot(path=args[2])
        elif cmd == 'shot':
            out, sub = args[0], (args[1] if len(args) > 1 else 'dash.cloudflare.com')
            pg = next((x for x in ctx.pages if sub in x.url), None)
            if pg is None:
                pg = await ctx.new_page()
                await pg.goto('https://dash.cloudflare.com/', wait_until='domcontentloaded', timeout=60000)
            await pg.wait_for_timeout(3000)
            print('url:', pg.url[:160]); print('title:', await pg.title())
            print('text:', (await pg.inner_text('body'))[:500].replace('\n', ' | '))
            await pg.screenshot(path=out)
        await b.close()

if __name__ == '__main__':
    asyncio.run(main(*sys.argv[1:]))
