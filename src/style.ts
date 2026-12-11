// Дизайн-токены сняты с YellowTDS (login.css + admin css): navy-фон, матричный дождь «01»,
// стеклянные панели с зелёным свечением, терминальный моно шрифт, Inter для интерфейса.
export const CSS = `
:root{
  --bg:#0b1527; --navy:#1b2a47;
  --panel:#111d35; --panel-2:#152036; --panel-3:#172642; --deep:#0d1830;
  --line:#2b3f67; --line-2:#34507c;
  --text:#dbe6ff; --title:#f8fbff; --muted:#8fa6c9; --muted-2:#91a5c5;
  --blue:#0d8cff; --cyan:#03a9f4; --link:#8fb8ff;
  --green:#00ff00; --teal:#24caa1;
  --yellow:#ffe600; --amber:#ffb606; --red:#ff5a3c;
  --font:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif;
  --mono:'JetBrains Mono','Courier New',ui-monospace,monospace;
  --glass:rgba(17,29,53,.82);
  --glow:0 8px 32px rgba(0,0,0,.35), inset 0 0 2px rgba(0,255,0,.28);
  --r:16px;
}
*,*::before,*::after{box-sizing:border-box}
html{color-scheme:dark}
body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:14px/1.45 var(--font);
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;overflow-x:hidden}
a{color:var(--link);text-decoration:none}
b,strong{color:var(--title)}
.mono{font-family:var(--mono)}
.green{color:var(--green)}
.num{font-family:var(--mono);font-variant-numeric:tabular-nums;letter-spacing:-.01em}

/* ---------- фон: дождь, сетка, блобы ---------- */
#rain{position:fixed;inset:0;width:100%;height:100%;z-index:0;opacity:.22;pointer-events:none}
.grid-overlay{position:fixed;inset:0;z-index:1;pointer-events:none;
  background-image:linear-gradient(rgba(0,255,0,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(0,255,0,.035) 1px,transparent 1px);
  background-size:20px 20px;mask-image:radial-gradient(ellipse at 50% 0%,#000 30%,transparent 85%)}
.blob{position:fixed;width:520px;height:520px;border-radius:50%;filter:blur(90px);z-index:0;pointer-events:none}
.b1{left:-220px;top:-220px;background:linear-gradient(#ff9100,#f7b733);opacity:.22}
.b2{right:-180px;bottom:-260px;background:linear-gradient(to right,#00c6ff,#0072ff);opacity:.22}

/* ---------- шапка ---------- */
.top{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:24px;
  padding:0 32px;min-height:72px;background:rgba(17,29,53,.78);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:16px;min-width:0}
.brand img{width:44px;height:44px;filter:drop-shadow(0 0 10px rgba(0,255,0,.35))}
.wordmark{font-weight:800;font-size:22px;letter-spacing:-.02em;color:var(--yellow);line-height:1;
  text-shadow:0 0 14px rgba(255,230,0,.25)}
.wordmark b{color:var(--green);text-shadow:0 0 12px rgba(0,255,0,.55)}
.tagline{font-family:var(--mono);font-size:11.5px;color:var(--muted);margin-left:6px;white-space:nowrap}
.tagline .green{text-shadow:0 0 6px rgba(0,255,0,.6)}
.actions{display:flex;align-items:center;gap:12px}
.seg{display:inline-flex;padding:4px;border-radius:12px;background:rgba(0,20,40,.6);border:1px solid rgba(0,255,0,.18);backdrop-filter:blur(8px)}
.seg a{font-family:var(--mono);font-size:12px;padding:7px 12px;border-radius:9px;color:var(--muted-2);white-space:nowrap;transition:all .2s ease}
.seg a:hover{color:var(--text);background:rgba(255,255,255,.05)}
.seg a.on{color:var(--green);background:rgba(0,255,0,.12);text-shadow:0 0 8px rgba(0,255,0,.5);box-shadow:inset 0 0 0 1px rgba(0,255,0,.25)}
.btn{position:relative;overflow:hidden;display:inline-flex;align-items:center;gap:8px;padding:10px 14px;border-radius:12px;
  background:rgba(0,20,40,.5);border:1px solid rgba(0,255,0,.22);color:var(--green);
  font:600 12px/1 var(--mono);text-transform:uppercase;letter-spacing:1px;transition:all .3s ease}
.btn:hover{transform:translateY(-2px);background:rgba(0,20,40,.75);border-color:rgba(0,255,0,.45);
  box-shadow:0 0 15px rgba(0,255,0,.18);color:var(--green);text-shadow:0 0 10px rgba(0,255,0,.45)}
.btn:active{transform:translateY(0)}
.btn::before{content:'';position:absolute;top:0;left:-100%;width:100%;height:100%;
  background:linear-gradient(90deg,transparent,rgba(0,255,0,.22),transparent);transition:left .5s}
.btn:hover::before{left:100%}
.btn span{position:relative}

/* ---------- каркас ---------- */
main{position:relative;z-index:2;max-width:none;padding:18px 32px 48px}
.status{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center;font-family:var(--mono);font-size:12px;color:var(--muted);margin-bottom:16px}
.status b{color:var(--text);font-weight:500}
.status .ok{color:var(--green);text-shadow:0 0 8px rgba(0,255,0,.55)}
.status .warn{color:var(--amber)}
.status .fail{color:var(--red)}
.cursor{display:inline-block;color:var(--green);animation:blink 1.06s steps(1) infinite;text-shadow:0 0 6px rgba(0,255,0,.6)}
@keyframes blink{50%{opacity:0}}

/* ---------- KPI ---------- */
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:18px}
.kpi{position:relative;background:var(--glass);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-radius:var(--r);
  border:1px solid rgba(0,255,0,.12);box-shadow:var(--glow);padding:16px 18px 14px;overflow:hidden;min-height:128px}
.kpi::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;border-radius:3px;
  background:linear-gradient(90deg,transparent,rgba(0,255,0,.55),transparent);animation:scan 9s linear infinite;pointer-events:none}
.kpis .kpi:nth-child(2)::before{animation-delay:2.2s}.kpis .kpi:nth-child(3)::before{animation-delay:4.4s}.kpis .kpi:nth-child(4)::before{animation-delay:6.6s}
@keyframes scan{0%{transform:translateY(-6px);opacity:0}6%{opacity:1}92%{opacity:1}100%{transform:translateY(134px);opacity:0}}
.kpi::after{content:'';position:absolute;left:18px;right:18px;top:0;height:2px;border-radius:2px;opacity:.85;filter:drop-shadow(0 0 6px currentColor)}
.kpi.c-cyan{color:var(--cyan)} .kpi.c-yellow{color:var(--yellow)} .kpi.c-green{color:var(--teal)} .kpi.c-blue{color:var(--blue)}
.kpi::after{background:currentColor}
.kpi-label{display:flex;align-items:center;gap:8px;font-family:var(--mono);font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.kpi-label i{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor;font-style:normal}
.kpi-value{display:flex;align-items:baseline;gap:10px;margin-top:8px}
.kpi-value .v{font:800 30px/1 var(--font);color:var(--title);letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.kpi-sub{margin-top:6px;font-family:var(--mono);font-size:12px;color:var(--muted)}
.kpi svg{position:absolute;right:16px;bottom:12px}
.chip{display:inline-block;font:500 11px/1 var(--mono);padding:4px 7px;border-radius:7px;border:1px solid transparent;white-space:nowrap}
.chip.up{color:var(--green);background:rgba(0,255,0,.08);border-color:rgba(0,255,0,.3);text-shadow:0 0 6px rgba(0,255,0,.45)}
.chip.down{color:var(--red);background:rgba(255,90,60,.08);border-color:rgba(255,90,60,.35)}
.chip.flat{color:var(--muted);background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.08)}
.chip.new{color:var(--yellow);background:rgba(255,230,0,.08);border-color:rgba(255,230,0,.35)}

/* ---------- карточка-таблица ---------- */
.card{position:relative;background:var(--glass);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-radius:var(--r);
  border:1px solid rgba(0,255,0,.1);box-shadow:var(--glow)}
.card::before{content:'';position:absolute;top:-1px;left:10%;right:10%;height:1px;pointer-events:none;
  background:linear-gradient(90deg,transparent,rgba(0,255,0,.6),transparent)}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 20px;border-bottom:1px solid var(--line)}
.card-head h2{margin:0;font:700 15px/1 var(--font);color:var(--title);letter-spacing:-.01em}
.card-head .sub{font-family:var(--mono);font-size:12px;color:var(--muted);margin-left:10px}
.legend{display:flex;gap:16px;font-family:var(--mono);font-size:11.5px;color:var(--muted)}
.legend i{display:inline-block;width:18px;height:2px;vertical-align:middle;margin-right:6px;border-radius:2px;font-style:normal}
.tbl-wrap{overflow-x:auto}
table.sites{width:100%;border-collapse:separate;border-spacing:0;min-width:980px}
.sites th,.sites td{padding:9px 12px;border-bottom:1px solid rgba(43,63,103,.55);white-space:nowrap;vertical-align:middle}
.sites thead tr:first-child th{padding-top:10px;padding-bottom:4px;border-bottom:0;font:600 10.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.1em}
.sites thead tr:first-child th.src{text-align:right}
.sites thead tr:first-child th.src .dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:7px;vertical-align:1px}
.sites thead tr:first-child th.g .dot{background:var(--cyan);box-shadow:0 0 8px var(--cyan)}
.sites thead tr:first-child th.b .dot{background:var(--blue);box-shadow:0 0 8px var(--blue)}
.sites thead tr:first-child th .asof{color:var(--muted);font-weight:400;letter-spacing:0;text-transform:none;margin-left:8px}
.sites thead tr:nth-child(2) th{padding-top:4px;padding-bottom:9px;font:500 11.5px/1 var(--font);color:var(--muted)}
.sites thead th a{color:inherit;display:inline-flex;align-items:center;gap:4px}
.sites thead th a:hover{color:var(--text)}
.sites thead th.r{text-align:right}
.sites thead th a.on{color:var(--green);text-shadow:0 0 8px rgba(0,255,0,.45)}
.sites th.sep,.sites td.sep{border-left:1px solid var(--line)}
.sites tbody tr.site{transition:background .15s ease,box-shadow .15s ease;cursor:pointer}
.sites tbody tr.site:hover{background:rgba(0,255,0,.045);box-shadow:inset 2px 0 0 var(--green)}
.sites tbody tr.site.open{background:rgba(0,255,0,.05);box-shadow:inset 2px 0 0 var(--green)}
.sites tbody tr.site:last-child td{border-bottom:0}
.host{display:flex;align-items:center;gap:10px}
.host .name{font:600 13px/1.2 var(--font);color:var(--title)}
.host .caret{color:var(--green);font-family:var(--mono);width:10px;display:inline-block;transition:transform .2s}
.open .host .caret{transform:rotate(90deg)}
.host .miss{display:inline-flex;gap:4px;margin-left:4px}
.host .miss i{font:500 9px/1 var(--mono);font-style:normal;padding:3px 4px;border-radius:4px;color:var(--amber);border:1px solid rgba(255,182,6,.35);background:rgba(255,182,6,.06);text-transform:uppercase;letter-spacing:.05em}
.sites td.r{text-align:right}
.metric .v{font:500 13.5px/1.2 var(--mono);color:var(--title);font-variant-numeric:tabular-nums}
.metric .d{margin-top:3px}
.spark{display:block;width:150px;height:30px}
.spark .impr{fill:none;stroke:var(--cyan);stroke-width:1.5}
.spark .clicks{fill:none;stroke:var(--yellow);stroke-width:1.8}
.spark .area{fill:url(#sgImpr)}
.empty{padding:40px 20px;text-align:center;font-family:var(--mono);font-size:13px;color:var(--muted)}
.empty .green{text-shadow:0 0 8px rgba(0,255,0,.5)}

/* ---------- детализация по сайту ---------- */
tr.detail-row>td{padding:0;background:rgba(13,24,48,.55);border-bottom:1px solid var(--line)}
.detail{padding:16px 20px 20px 42px;display:grid;grid-template-columns:1fr;gap:16px}
.detail .loading{font-family:var(--mono);font-size:13px;color:var(--green);text-shadow:0 0 8px rgba(0,255,0,.5);padding:14px 0}
.detail .err{font-family:var(--mono);font-size:12.5px;color:var(--red)}
.chart{width:100%;height:96px;display:block}
.chart .impr{fill:url(#chImpr);stroke:var(--cyan);stroke-width:1.5}
.chart .clicks{fill:none;stroke:var(--yellow);stroke-width:1.8;filter:drop-shadow(0 0 3px rgba(255,230,0,.45))}
.chart .axis{fill:var(--muted);font:10px var(--mono)}
.chart .gridline{stroke:rgba(43,63,103,.7);stroke-width:1}
.chart-head{display:flex;justify-content:space-between;align-items:center;font-family:var(--mono);font-size:11.5px;color:var(--muted);margin-bottom:4px}
.dgrid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.mini{background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:12px 14px;min-width:0}
.mini h3{margin:0 0 4px;font:700 13px/1.2 var(--font);color:var(--title)}
.mini h3 small{font:500 11px var(--mono);color:var(--muted);margin-left:8px;text-transform:none;letter-spacing:0}
.mini .hint{font-family:var(--mono);font-size:11px;color:var(--muted);margin-bottom:8px}
.mini table{width:100%;border-collapse:collapse}
.mini th{font:600 10.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.08em;color:var(--muted);text-align:left;padding:6px 6px;border-bottom:1px solid var(--line)}
.mini td{padding:6px 6px;border-bottom:1px solid rgba(43,63,103,.45);font-size:12.5px;vertical-align:top}
.mini tr:last-child td{border-bottom:0}
.mini td.q{max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text)}
.mini td.p{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--mono);font-size:11.5px;color:var(--link)}
.mini th.r,.mini td.r{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums}
.mini td.r{color:var(--title)}
.pos{display:inline-flex;align-items:center;gap:8px}
.pos i{display:inline-block;position:relative;width:54px;height:4px;border-radius:2px;font-style:normal;
  background:linear-gradient(90deg,var(--green),var(--amber) 55%,var(--red))}
.pos i::after{content:'';position:absolute;top:-2.5px;left:var(--x);width:2px;height:9px;background:#fff;box-shadow:0 0 6px #fff;border-radius:1px}

/* ---------- вход ---------- */
.btn[type=submit]{cursor:pointer}
.actions form{margin:0}
.btn.ghost{color:var(--muted-2);border-color:var(--line-2)}
.btn.ghost:hover{color:var(--text);border-color:var(--text);box-shadow:none;text-shadow:none}
.login{position:relative;z-index:2;min-height:100vh;display:grid;place-items:center;padding:24px}
.login-card{position:relative;overflow:hidden;width:min(420px,100%);margin:0;padding:38px 34px 30px;text-align:center;
  background:var(--glass);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-radius:20px;
  border:1px solid rgba(0,255,0,.2);box-shadow:var(--glow),0 0 80px rgba(0,255,0,.07)}
.login-card::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;
  background:linear-gradient(90deg,transparent,rgba(0,255,0,.6),transparent);animation:scan-tall 7s linear infinite;pointer-events:none}
@keyframes scan-tall{0%{transform:translateY(-6px);opacity:0}6%{opacity:1}94%{opacity:1}100%{transform:translateY(520px);opacity:0}}
.login-card img{width:78px;height:78px;filter:drop-shadow(0 0 18px rgba(0,255,0,.45))}
.login-title{display:block;margin-top:14px;font-size:30px}
.login-sub{font-family:var(--mono);font-size:12px;color:var(--muted);margin-top:8px}
.login-sub .green{text-shadow:0 0 6px rgba(0,255,0,.6)}
.field{margin-top:28px;text-align:left}
.field label{display:block;font:600 10.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.1em;color:var(--muted);margin-bottom:8px}
.field input{width:100%;padding:13px 14px;border-radius:12px;border:1px solid var(--line-2);background:rgba(0,20,40,.6);color:var(--title);
  font:500 15px var(--mono);outline:0;transition:border-color .2s ease,box-shadow .2s ease}
.field input:focus{border-color:rgba(0,255,0,.55);box-shadow:0 0 0 3px rgba(0,255,0,.1),0 0 22px rgba(0,255,0,.12)}
.login-btn{width:100%;justify-content:center;margin-top:16px;padding:14px;font-size:13px}
.login-err{margin-top:16px;font:500 12px/1.5 var(--mono);color:var(--red);text-shadow:0 0 8px rgba(255,90,60,.4)}
.login-hint{margin-top:18px;font:11px/1.6 var(--mono);color:var(--muted)}
.setup{position:relative;z-index:2;max-width:580px;margin:48px auto;padding:20px 24px;font:13px/1.65 var(--mono);color:var(--amber);
  background:var(--glass);border:1px solid rgba(255,182,6,.35);border-radius:12px;box-shadow:var(--glow)}
.setup b{display:block;margin-bottom:6px;color:var(--title)}
.setup code{color:var(--green);text-shadow:0 0 6px rgba(0,255,0,.5)}

footer{position:relative;z-index:2;padding:0 32px 28px;font-family:var(--mono);font-size:11px;color:var(--muted);display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
footer a{color:var(--muted)} footer a:hover{color:var(--green)}

@media (max-width:1180px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:860px){
  .top{padding:0 16px;flex-wrap:wrap;min-height:0;padding-top:10px;padding-bottom:10px}
  main{padding:14px 16px 40px}.tagline{display:none}.dgrid{grid-template-columns:1fr}.detail{padding-left:20px}
  .kpis{grid-template-columns:1fr}
}
@media (prefers-reduced-motion:reduce){
  #rain{display:none}.kpi::before,.login-card::before{display:none}.cursor{animation:none}.btn,.btn::before,.host .caret{transition:none}
}
`;
