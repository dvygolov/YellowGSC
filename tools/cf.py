"""Помощник для разовых действий в дашборде Cloudflare внутри YellowFox-профиля.

Запускается Windows-python (venv YellowFox), потому что Playwright-эндпоинт Camoufox слушает только [::1]
на стороне Windows (см. yf.py). Секреты не печатаются: логин берёт CF_EMAIL / CF_PASS из окружения
(передавать через WSLENV), код 2FA читается из почты в той же сессии и вводится сразу.

  cf.py <ws> login [shot.png]
  cf.py <ws> two-factor [shot.png]      # код из письма Cloudflare в outlook-вкладке → форма /two-factor
  cf.py <ws> goto <url> [pageSubstring] [shot.png]
  cf.py <ws> status
  cf.py <ws> els [pageSubstring]        # видимые кнопки/поля/ссылки
  cf.py <ws> click <text-or-css> [pageSubstring]
  cf.py <ws> fill <css> <value> [pageSubstring]
  cf.py <ws> select <css> <visibleText> [pageSubstring]
  cf.py <ws> text [pageSubstring]
  cf.py <ws> bing-inspect <siteUrl> [request] [pageSubstring]   # Bing Webmaster: статус URL и «Request indexing»
"""
import asyncio, os, re, sys
from playwright.async_api import async_playwright

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


async def settle(pg, ms=4000):
    await pg.wait_for_timeout(ms)


def pick(ctx, sub):
    pages = [x for x in ctx.pages if not sub or sub in x.url]
    return pages[-1] if pages else None


async def report(pg, shot=None, n=700):
    print("url:", pg.url[:170])
    print("title:", await pg.title())
    print("text:", (await pg.inner_text("body"))[:n].replace("\n", " | "))
    if shot:
        await pg.screenshot(path=shot)


DUMP_JS = """() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const out = [];
  const short = (s) => (s || '').replace(/\\s+/g, ' ').trim().slice(0, 70);
  const label = (e) => short(e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.getAttribute('title') || '');
  for (const e of document.querySelectorAll('button, a[href], input, select, textarea, [role="combobox"], [role="listbox"], [role="option"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], label, [role="group"]')) {
    if (!vis(e)) continue;
    const tag = e.tagName.toLowerCase();
    const attrs = [];
    for (const a of ['name', 'id', 'type', 'role', 'value', 'aria-label', 'placeholder', 'href']) {
      const v = e.getAttribute(a);
      if (v && !['value'].includes(a)) attrs.push(a + '=' + JSON.stringify(short(v)));
    }
    if (tag === 'input' && e.value) attrs.push('value=' + JSON.stringify(short(e.value)));
    if (tag === 'select') attrs.push('options=' + JSON.stringify([...e.options].map((o) => o.text.trim()).slice(0, 12).join(' | ')));
    out.push(tag + (attrs.length ? '[' + attrs.join(' ') + ']' : '') + ' :: ' + label(e));
  }
  return out.join('\\n');
}"""


async def main(ws, cmd, *args):
    async with async_playwright() as p:
        b = await p.firefox.connect(ws, timeout=30000)
        ctx = b.contexts[0]
        if cmd == "login":
            pg = pick(ctx, "dash.cloudflare.com") or await ctx.new_page()  # goto/blank уже открытые вкладки используются
            await pg.goto("https://dash.cloudflare.com/login", wait_until="domcontentloaded", timeout=60000)
            await settle(pg, 5000)
            await pg.fill('input[name="email"]', os.environ["CF_EMAIL"])
            await pg.fill('input[name="password"]', os.environ["CF_PASS"])
            await pg.click('button[type="submit"], button:has-text("Sign in")')
            await settle(pg, 12000)
            await report(pg, args[0] if args else None)
        elif cmd == "two-factor":
            mail = pick(ctx, "outlook.live.com")
            dash = pick(ctx, "dash.cloudflare.com/two-factor")
            if not mail or not dash:
                print("нет вкладок:", bool(mail), bool(dash))
                return
            await mail.goto("https://outlook.live.com/mail/0/inbox/other", wait_until="domcontentloaded", timeout=60000)
            await settle(mail, 7000)
            # самое свежее письмо Cloudflare в списке
            row = mail.locator('[role="listbox"] [role="option"], [role="listbox"] [role="row"], [role="option"], [role="row"]').filter(has_text=re.compile("cloudflare", re.I)).first
            await row.click(timeout=20000)
            await settle(mail, 6000)
            body = await mail.inner_text('[aria-label^="Message body"], [role="document"], body')
            # код стоит рядом со словом code / verification: берём ближайшую к нему 7-значную группу
            flat = re.sub(r"\s+", " ", body)
            best, bestd = None, 10**9
            for m in re.finditer(r"(?<!\d)(\d{7})(?!\d)", flat):
                ctx = flat[max(0, m.start() - 160):m.start()]
                k = max(ctx.lower().rfind("code"), ctx.lower().rfind("verification"))
                d = len(ctx) - k if k >= 0 else 10**9
                if d < bestd:
                    best, bestd = m.group(1), d
            print("код найден:", bool(best), "| письмо:", flat[:220].replace(" | ", " | "))
            if not best:
                print("нет 7-значного кода рядом со словом code; фрагмент:", flat[:600])
                return
            code = best
            inp = dash.locator('input[type="text"], input[type="tel"], input[type="number"], input[inputmode="numeric"]').first
            await inp.fill(code)
            await dash.click('button[type="submit"], button:has-text("Verify")')
            await settle(dash, 12000)
            await report(dash, args[0] if args else None, 500)
        elif cmd == "two-factor2":
            # Resend → ждём письмо с Time: >= момента Resend (коды от прошлых запросов недействительны) → вводим
            from datetime import datetime, timezone, timedelta
            dash = pick(ctx, "dash.cloudflare.com/two-factor")
            mail = pick(ctx, "outlook.live.com")
            if not dash or not mail:
                print("нет вкладок:", bool(dash), bool(mail))
                return
            t_click = datetime.now(timezone.utc) - timedelta(seconds=90)
            await dash.get_by_text("Resend", exact=False).first.click(timeout=10000)
            print("Resend нажат", t_click.strftime("%H:%M:%S"))
            code = None
            for attempt in range(16):
                await mail.goto("https://outlook.live.com/mail/0/inbox/other", wait_until="domcontentloaded", timeout=60000)
                await settle(mail, 6000)
                rows = mail.locator('[role="option"], [role="row"]').filter(has_text=re.compile("cloudflare", re.I)).filter(has_not_text="11/26")
                n = min(await rows.count(), 4)
                for i in range(n):
                    await rows.nth(i).click(timeout=20000)
                    await settle(mail, 4000)
                    flat = re.sub(r"\s+", " ", await mail.inner_text("body"))
                    tm = re.search(r"Time: (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) UTC", flat)
                    if not tm:
                        continue
                    t_mail = datetime.strptime(tm.group(1), "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
                    print("письмо", i, "Time:", t_mail.strftime("%H:%M:%S"), "| fresh:", t_mail >= t_click)
                    if t_mail >= t_click:
                        k = flat.find("Enter this code")
                        m = re.search(r"(?<!\d)(\d{7})(?!\d)", flat[k:k + 300]) if k >= 0 else None
                        if m:
                            code = m.group(1)
                            break
                if code:
                    break
                await settle(mail, 8000)
            print("код получен:", bool(code))
            if not code:
                await report(dash, args[0] if args else None, 300)
                return
            inp = dash.locator('input[type="text"], input[type="tel"], input[type="number"], input[inputmode="numeric"]').first
            await inp.fill(code)
            await dash.click('button[type="submit"], button:has-text("Verify")')
            await settle(dash, 12000)
            await report(dash, args[0] if args else None, 500)
        elif cmd == "login2":
            # 1) уборка: из outlook-вкладок оставляю одну, остальные (созданные мной окна) закрываю
            mails = [x for x in ctx.pages if "outlook.live.com" in x.url]
            for extra in mails[1:]:
                await extra.close()
            dash = next((x for x in ctx.pages if x.url in ("about:blank", "")), None)
            if dash is None:
                opener = ctx.pages[0]
                async with ctx.expect_page(timeout=8000) as ev:
                    await opener.evaluate("(t) => window.open(t, '_blank', 'noopener,noreferrer')", "about:blank")
                dash = await ev.value
            # 2) логин
            await dash.goto("https://dash.cloudflare.com/login", wait_until="domcontentloaded", timeout=60000)
            await settle(dash, 5000)
            await dash.fill('input[name="email"]', os.environ["CF_EMAIL"])
            await dash.fill('input[name="password"]', os.environ["CF_PASS"])
            await dash.click('button[type="submit"], button:has-text("Sign in")')
            await settle(dash, 10000)
            print("after login:", dash.url[:120])
            if "/two-factor" not in dash.url:
                await report(dash, args[0] if args else None, 400)
                return
            # 3) вкладка почты (reuse либо window.open → вкладка)
            mail = next((x for x in ctx.pages if "outlook.live.com" in x.url), None)
            if mail is None:
                async with ctx.expect_page(timeout=10000) as ev:
                    await dash.evaluate("(t) => window.open(t, '_blank', 'noopener,noreferrer')", "https://outlook.live.com/mail/0/inbox/other")
                mail = await ev.value
            code = None
            for attempt in range(10):
                if "/two-factor" not in dash.url:
                    break
                await mail.goto("https://outlook.live.com/mail/0/inbox/other", wait_until="domcontentloaded", timeout=60000)
                await settle(mail, 6000)
                rows = mail.locator('[role="option"], [role="row"]').filter(has_text=re.compile("cloudflare", re.I)).filter(has_not_text="11/26")
                if await rows.count():
                    await rows.first.click(timeout=20000)
                    await settle(mail, 5000)
                    flat = re.sub(r"\s+", " ", await mail.inner_text("body"))
                    k = flat.find("Enter this code")
                    win = flat[k:k + 400] if k >= 0 else flat
                    m = re.search(r"(?<!\d)(\d{7})(?!\d)", win)
                    if m:
                        code = m.group(1)
                        break
                if attempt == 2:
                    try:
                        await dash.get_by_text("Resend", exact=False).first.click(timeout=5000)
                        print("Resend нажат")
                    except Exception as exc:
                        print("Resend:", str(exc)[:120])
                print("письма нет, попытка", attempt + 1)
                await settle(mail, 10000)
            print("код получен:", bool(code))
            if not code:
                await report(dash, args[0] if args else None, 400)
                return
            inp = dash.locator('input[type="text"], input[type="tel"], input[type="number"], input[inputmode="numeric"]').first
            await inp.fill(code)
            await dash.click('button[type="submit"], button:has-text("Verify")')
            await settle(dash, 12000)
            await report(dash, args[0] if args else None, 500)
        elif cmd == "bing-inspect":
            # bing-inspect <siteUrl> [request] [pageSubstring] — URL Inspection в Bing Webmaster.
            # request: нажать «Request indexing» → подтвердить Submit; печатает статус и остаток квоты.
            site = args[0]
            request = "request" in args[1:]
            pg = pick(ctx, next((a for a in args[1:] if a != "request"), "bing.com/webmasters"))
            if pg is None:
                print("нет вкладки bing.com/webmasters")
                return
            flat = lambda t: re.sub(r"\s+", " ", t).strip()
            await pg.goto(f"https://www.bing.com/webmasters/urlinspection?siteUrl={site}", wait_until="domcontentloaded", timeout=60000)
            await settle(pg, 6000)
            await pg.fill('input[data-tag="urlInspectionInput"]', site)
            await pg.click('button[data-tag="inspectBtn"]')
            await pg.wait_for_selector('[data-tag="urlInspectionIndexCard"]', timeout=60000)
            await settle(pg, 1500)
            card = flat(await pg.inner_text('[data-tag="urlInspectionIndexCard"]'))
            print(site, "|", card[:170])
            if not request or "request indexing button" not in card.lower():
                return
            await pg.click('[data-tag="requestIndexingButton"]')
            await pg.wait_for_selector('button[data-tag="submitBtn"]', timeout=15000)
            quota = flat(await pg.inner_text(".modalBody"))
            await pg.click('button[data-tag="submitBtn"]')
            try:
                await pg.wait_for_selector('[role="alert"]', timeout=20000)
                result = flat(await pg.inner_text('[role="alert"]'))
            except Exception:
                result = "нет ответа от Bing"
            print("   →", (quota[quota.find("Quota left"):][:40] if "Quota left" in quota else "квота не показана"), "|", result[:120])
        elif cmd == "mail-debug":
            mail = pick(ctx, "outlook.live.com")
            folder = args[1] if len(args) > 1 else "inbox"
            await mail.goto("https://outlook.live.com/mail/0/" + folder, wait_until="domcontentloaded", timeout=60000)
            await settle(mail, 8000)
            rows = mail.locator('[role="option"], [role="row"]').filter(has_text=re.compile("cloudflare", re.I))
            n = await rows.count()
            print("строк с Cloudflare:", n)
            for i in range(min(n, 4)):
                print("  row", i, ":", (await rows.nth(i).inner_text())[:160].replace("\n", " | "))
            await rows.first.click(timeout=20000)
            await settle(mail, 6000)
            flat = re.sub(r"\s+", " ", await mail.inner_text("body"))
            k = flat.find("Verify")
            frag = flat[max(0, k - 200):k + 900] if k >= 0 else flat[-1500:]
            print("фрагмент:", re.sub(r"(?<!\d)(\d)(\d{5})(\d)(?!\d)", r"\1*****\3", frag))
            await mail.screenshot(path=args[0] if args else "C:\\Users\\allsp\\AppData\\Local\\Temp\\cf-mail.png")
        elif cmd == "goto":
            pg = pick(ctx, args[1] if len(args) > 1 else "")
            if pg is None:
                # вкладка, а не окно: reuse about:blank либо window.open из первой страницы (как делает брокер YellowFox)
                pg = next((x for x in ctx.pages if x.url in ("about:blank", "")), None)
                if pg is None:
                    async with ctx.expect_page(timeout=10000) as ev:
                        await ctx.pages[0].evaluate("(t) => window.open(t, '_blank', 'noopener,noreferrer')", args[0])
                    pg = await ev.value
            await pg.goto(args[0], wait_until="domcontentloaded", timeout=60000)
            await settle(pg, 8000)
            await report(pg, args[2] if len(args) > 2 else None)
        elif cmd == "status":
            for i, pg in enumerate(ctx.pages):
                print(i, pg.url[:140], "|", (await pg.title())[:70])
        else:
            sub = None
            if cmd in ("els", "text", "click", "select", "eval", "perm", "create-token") and len(args) >= 2:
                sub = args[-1]
            elif cmd == "fill" and len(args) >= 3:
                sub = args[-1]
            pg = pick(ctx, sub)
            if pg is None:
                print("нет вкладки", sub)
                return
            if cmd == "create-token":
                # Create Token → значение токена пишется в файл (не в stdout)
                if "copy your token" not in (await pg.inner_text("body")).lower():
                    await pg.get_by_text("Create Token", exact=True).first.click(timeout=10000)
                    await settle(pg, 7000)
                flat = re.sub(r"\s+", " ", await pg.inner_text("body"))
                cands = sorted(set(re.findall(r"(?<![A-Za-z0-9_-])([A-Za-z0-9_-]{35,70})(?![A-Za-z0-9_-])", flat)))
                print("url:", pg.url[:120], "| кандидатов:", len(cands), "| длины:", [len(c) for c in cands])
                if not cands:
                    print("текст:", flat[:600])
                    return
                with open(args[0], "w", encoding="utf-8") as f:
                    f.write(cands[0])
                print("токен сохранён в файл, хвост: …" + cands[0][-3:])
            if cmd == "perm":
                # perm <scope: account|zone> <aria-label>[;<aria-label>...] — отметить чекбоксы групп прав через поиск
                for label in args[0].split(";"):
                    await pg.fill('input[aria-label="Search for permission groups..."]', label.split(",")[0])
                    await settle(pg, 1200)
                    box = pg.locator(f'[role="checkbox"][aria-label="{label}"]').first
                    await box.click(timeout=8000)
                    await settle(pg, 500)
                    print(label, "→", await box.get_attribute("aria-checked"))
                await pg.fill('input[aria-label="Search for permission groups..."]', "")
                await settle(pg, 800)
                print(await pg.evaluate("() => [...document.querySelectorAll('[role=\"checkbox\"][aria-checked=\"true\"]')].map(e => e.getAttribute('aria-label')).join(' | ')"))
            if cmd == "eval":
                res = await pg.evaluate(args[0])
                print(res if isinstance(res, str) else __import__("json").dumps(res, ensure_ascii=False)[:6000])
            elif cmd == "els":
                print(await pg.evaluate(DUMP_JS))
            elif cmd == "text":
                print((await pg.inner_text("body"))[:3000].replace("\n", " | "))
            elif cmd == "click":
                target = args[0]
                loc = pg.locator(target).first
                try:
                    await loc.click(timeout=5000)
                except Exception:
                    await pg.get_by_text(target, exact=False).first.click(timeout=10000)
                await settle(pg, 5000)
                await report(pg, n=400)
            elif cmd == "fill":
                await pg.locator(args[0]).first.fill(args[1])
                await settle(pg, 1000)
                print("filled", args[0])
            elif cmd == "select":
                el = pg.locator(args[0]).first
                tag = await el.evaluate("e => e.tagName.toLowerCase()")
                if tag == "select":
                    await el.select_option(label=args[1])
                else:
                    await el.click()
                    await settle(pg, 1500)
                    await pg.locator('[role="option"], li, [role="menuitem"], [role="listbox"] *').filter(has_text=args[1]).last.click(timeout=8000)
                await settle(pg, 2500)
                await report(pg, n=300)
        await b.close()


if __name__ == "__main__":
    asyncio.run(main(*sys.argv[1:]))
