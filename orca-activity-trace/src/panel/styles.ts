export const CSS = `
:root, html.dark {
  color-scheme:dark; --bg:var(--orca-background,#15181E); --fg:var(--orca-foreground,#E6EAF1);
  --ok:#63D5B1; --bad:#FF96A5; --amber:#FFCB72; --blue:#89BAFF; --ink:86%;
  --line:var(--orca-border,color-mix(in srgb,var(--fg) 13%,var(--bg)));
  --surface:color-mix(in srgb,var(--fg) 6%,var(--bg));
  --surface1:color-mix(in srgb,var(--fg) 4%,var(--bg));
  --surface2:color-mix(in srgb,var(--fg) 9%,var(--bg));
  --muted:color-mix(in srgb,var(--fg) 69%,var(--bg));
  --mono:var(--orca-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); --radius:var(--orca-radius,8px);
  --tile-alpha:18%; --wash-live:8%; --wash-bad:8%;
}
html.light {
  color-scheme:light; --bg:var(--orca-background,#FFFFFF); --fg:var(--orca-foreground,#1C2734);
  --ok:#086A50; --bad:#A72843; --amber:#874509; --blue:#1F53A8; --ink:62%;
  --surface1:color-mix(in srgb,var(--fg) 3%,var(--bg));
  --surface2:color-mix(in srgb,var(--fg) 6%,var(--bg));
  --muted:color-mix(in srgb,var(--fg) 68%,var(--bg));
  --tile-alpha:13%; --wash-live:6%; --wash-bad:6%;
}
* { box-sizing:border-box }
body { margin:0; background:var(--bg); color:var(--fg); font:12px/1.45 var(--orca-font-sans,system-ui,-apple-system,sans-serif); -webkit-font-smoothing:antialiased }
main { padding:0 8px 18px; --height:28px; --strength:100% }
.standard { --height:34px; font-size:13px }
.soft { --strength:75% } .faded { --strength:50% } .dim { --strength:25% }
button { color:inherit; background:transparent; border:none; font:inherit; padding:3px 6px; cursor:pointer; border-radius:6px; text-align:left }
button:hover:not(:disabled) { background:var(--surface) } button:disabled { cursor:default; opacity:.4 }
button:focus-visible { outline:2px solid var(--orca-ring,var(--blue)); outline-offset:-2px }
nav,header,.row,.summary,.file,aside,.fold-right,.row-right,.file-stat,.detail-meta,.confirm-actions { display:flex; align-items:center; gap:6px; min-width:0 }
.topbar { position:sticky; top:0; z-index:3; background:var(--bg); border-bottom:1px solid var(--line); margin:0 -8px 8px; padding:0 8px }
nav { min-height:32px; padding:3px 0; gap:3px; color:var(--muted); justify-content:flex-end }
.nav-summary { display:flex; align-items:center; gap:10px; margin-right:auto; font-size:11.5px; font-variant-numeric:tabular-nums; white-space:nowrap; overflow:hidden }
.nav-summary span { display:inline-flex; align-items:center; gap:5px }
.nav-summary .working { color:var(--blue) }
.nav-summary .waiting::before { content:""; width:6px; height:6px; border-radius:50%; background:var(--amber) }
.icon-btn { width:26px; height:26px; border-radius:6px; display:inline-flex; align-items:center; justify-content:center; flex:none; padding:0; color:var(--muted) }
.icon-btn:hover:not(:disabled) { color:var(--fg) }
.icon-btn:active:not(:disabled) { transform:scale(.95) }
.icon-btn[data-action=reset]:hover:not(:disabled),.icon-btn.danger:hover:not(:disabled) { color:var(--bad); background:color-mix(in srgb,var(--bad) 13%,transparent) }
.confirm-bar { justify-content:space-between; padding:4px 0 8px; font-size:11.5px; color:var(--amber); flex-wrap:nowrap }
.confirm-actions { flex:none; gap:4px }
.confirm-actions button { background:var(--surface1); border:1px solid var(--line) }
.confirm-actions svg { width:15px; height:15px }
.confirm-actions button.danger { color:var(--bad); border-color:color-mix(in srgb,var(--bad) 35%,transparent) }
article { border:1px solid var(--line); border-radius:8px; margin-bottom:8px; overflow:hidden; background:color-mix(in srgb,var(--fg) 2.5%,var(--bg)) }
article.collapsed { margin-bottom:6px }
article.archived { opacity:.84 }
article.archived:hover,article.archived:focus-within { opacity:1 }
.archive-group { margin-top:10px; padding-top:8px; border-top:1px solid var(--line); display:flex; flex-direction:column; gap:6px }
.archive-toggle { width:100%; display:flex; align-items:center; gap:6px; min-height:28px; padding:4px 6px; border-radius:6px; color:var(--muted); font-size:11.5px; font-weight:600 }
.archive-toggle:hover { color:var(--fg); background:var(--surface) }
.archive-ico { display:inline-flex; align-items:center; color:var(--muted); flex:none }
.archive-toggle .pill { margin-left:auto }
.archive-list { display:flex; flex-direction:column }
.empty.is-quiet { padding:22px 16px }
header { background:var(--surface1); padding:7px 8px; min-height:46px; border-bottom:1px solid var(--line) }
article.collapsed header { border-bottom:none }
.card-toggle { display:flex; align-items:center; gap:7px; min-width:0; flex:1; padding:2px 4px; margin:-2px -4px }
.card-toggle:hover { background:color-mix(in srgb,var(--fg) 5%,transparent) }
.chev-svg { flex:none; color:var(--muted); opacity:.75 }
.agent-avatar,.model-logo { flex:none; display:block; color:var(--brand,var(--muted)) }
.agent-avatar { padding:3px; border-radius:30%; background:color-mix(in srgb,currentColor 15%,transparent) }
.empty .agent-avatar { padding:5px }
[data-brand=pi],[data-brand=codeium],[data-brand=windsurf] { --brand:#63D5B1 }
[data-brand=antigravity],[data-brand=qwen],[data-brand=omp] { --brand:#A78BFA }
[data-brand=claude],[data-brand=mistral] { --brand:#E5855B }
[data-brand=codex],[data-brand=openai],[data-brand=deepseek],[data-brand=copilot],[data-brand=meta],[data-brand=perplexity] { --brand:#60A5FA }
[data-brand=gemini] { --brand:#8AB4F8 }
.agent-avatar[data-brand=gemini] { --brand:#7EB3FF; background:color-mix(in srgb,#A78BFA 16%,transparent) }
[data-brand=orca],[data-brand=glm],[data-brand=trae],[data-brand=doubao] { --brand:#38BDF8 }
[data-brand=minimax] { --brand:#F472B6 }
[data-brand=mimo],[data-brand=aider] { --brand:#FB923C }
[data-brand=kilo] { --brand:#FACC15 }
[data-brand=kimi],[data-brand=grok],[data-brand=opencode],[data-brand=cursor],[data-brand=droid],[data-brand=cline],[data-brand=ollama] { --brand:var(--fg) }
html.light .agent-avatar,html.light .model-logo { color:color-mix(in srgb,var(--brand,var(--muted)) 64%,#101828) }
.identity { display:flex; flex-direction:column; min-width:0; flex:1; gap:1px }
.id-top { display:flex; align-items:center; gap:6px; min-width:0 }
.agent-name { font-size:13px; line-height:17px; font-weight:600; flex:0 1 auto; min-width:0 }
.model-tag { display:inline-flex; align-items:center; gap:4px; min-width:0; overflow:hidden; flex:0 1000 auto }
.model-name { font-size:11px; line-height:15px; color:var(--muted) }
.id-title { font-size:12px; line-height:16px; color:var(--fg); opacity:.88 }
.id-sub { font-size:11.5px; line-height:15px }
.card-status { display:flex; align-items:center; gap:6px; flex:none }
.chip { display:inline-flex; align-items:center; gap:5px; font-size:11px; font-weight:600; padding:2px 7px; border-radius:999px; white-space:nowrap; flex:none; background:var(--surface2); color:var(--muted) }
.chip i { width:6px; height:6px; border-radius:50%; background:currentColor; flex:none }
.chip.done,.chip.unknown { background:transparent }
.chip.working { color:var(--blue); background:color-mix(in srgb,var(--blue) 13%,transparent) }
.chip.waiting,.chip.blocked { color:var(--amber); background:color-mix(in srgb,var(--amber) 14%,transparent); border:1px solid color-mix(in srgb,var(--amber) 34%,transparent) }
.chip-short { display:none }
.remote,aside { padding:9px 10px; color:var(--muted) } aside { flex-wrap:wrap; color:var(--amber) }
.remote.is-waiting { display:flex; align-items:center; gap:6px }
.remote.is-waiting .curve-loader { color:var(--blue) }
.empty { display:flex; flex-direction:column; align-items:center; text-align:center; gap:6px; padding:34px 18px; line-height:1.6; color:var(--muted) }
.empty .curve-loader { color:var(--blue) }
.empty strong { color:var(--fg); font-size:13px }
.empty p { margin:0; font-size:12px }
.clip { min-width:0; text-overflow:ellipsis; white-space:nowrap; overflow:hidden }
code,pre,time,.numbers,.row-summary,.file-path { font-family:var(--mono); font-size:12px }
time { font-variant-numeric:tabular-nums; white-space:nowrap; font-size:11.5px }
.muted,time,small,.glyph-canceled { color:var(--muted) }
.nowrap { white-space:nowrap }
section { padding:4px; display:flex; flex-direction:column; gap:2px }
section+section { border-top:1px solid var(--line) }

/* Category hues: blue read/list/search, teal-green edit/write, purple think/plan/agent, copper shell, cyan web/browser */
[data-look=think]{--h:#B39DFF} [data-look=read]{--h:#7EB3FF} [data-look=list]{--h:#7EB3FF}
[data-look=edit]{--h:#63D5B1} [data-look=write]{--h:#63D5B1} [data-look=shell]{--h:#F4A261}
[data-look=search]{--h:#8FA4FF} [data-look=web]{--h:#5CE1E6} [data-look=browser]{--h:#5CE1E6}
[data-look=agent]{--h:#D99BFF} [data-look=plan]{--h:#9D8CFF} [data-look=ask]{--h:#FFCB72}
[data-look=mcp]{--h:#F48FB1} [data-look=orca]{--h:#67C8FF} [data-look=skill]{--h:#A9E072} [data-look=other]{--h:#A1ACBB}
html.light [data-look=think]{--h:#6D38D6} html.light [data-look=read]{--h:#1F53A8} html.light [data-look=list]{--h:#1F53A8}
html.light [data-look=edit]{--h:#086A50} html.light [data-look=write]{--h:#086A50} html.light [data-look=shell]{--h:#B84D14}
html.light [data-look=search]{--h:#3F4EC6} html.light [data-look=web]{--h:#0E6E85} html.light [data-look=browser]{--h:#0E6E85}
html.light [data-look=agent]{--h:#8E24AA} html.light [data-look=plan]{--h:#5B46C8} html.light [data-look=ask]{--h:#874509}
html.light [data-look=mcp]{--h:#AD1457} html.light [data-look=orca]{--h:#075E91} html.light [data-look=skill]{--h:#3F6E11} html.light [data-look=other]{--h:#556478}

/* Fold summary header + proportional look bar + expanded drawer */
.summary { width:100%; min-height:var(--height); padding:3px 6px; border-radius:6px; gap:6px; flex-wrap:nowrap }
.summary.is-open.tone-completed { background:color-mix(in srgb,var(--ok) var(--wash-live),transparent) }
.summary.is-open.tone-failed { background:color-mix(in srgb,var(--bad) var(--wash-bad),transparent) }
.summary.is-open.tone-running { background:color-mix(in srgb,var(--blue) var(--wash-live),transparent) }
.summary.is-open.tone-unknown { background:color-mix(in srgb,var(--amber) var(--wash-live),transparent) }
.fold-tile { width:18px; height:18px; border-radius:5px; display:inline-flex; align-items:center; justify-content:center; flex:none }
.fold-tile.tone-completed { color:var(--ok) }
.fold-tile.tone-failed { color:var(--bad) }
.fold-tile.tone-running { color:var(--blue) }
.fold-tile.tone-unknown { color:var(--amber) }
.fold-tile.tone-canceled { color:var(--muted) }
.fold-title { font-size:12.5px; font-weight:600; white-space:nowrap; flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis }
.look-bar { display:inline-flex; flex:0 1 52px; min-width:0; height:5px; border-radius:999px; overflow:hidden; gap:1px }
.look-bar i { background:var(--h); height:100%; display:block; min-width:0 }
.fold-right,.row-right { margin-left:auto; flex:none; gap:5px }
.file-stat { gap:4px; font-size:11.5px }
.fold-drawer { margin:2px 4px 4px 8px; padding:6px 8px; border-radius:6px; background:var(--surface1); border-left:2px solid var(--line); display:flex; flex-direction:column; gap:3px }
.fold-drawer.has-fail { border-left-color:var(--bad) }
.drawer-note { font-size:11px; color:var(--muted); margin-bottom:2px }
.file { padding:2px 2px; gap:6px }
.drawer-ico { display:inline-flex; flex:none } .drawer-ico.ok { color:var(--ok) } .drawer-ico.bad { color:var(--bad) }
.file .numbers,.file .blocks,.file .pill { flex:none }
.file .file-path,.file code { flex:1; min-width:0 }

/* Activity rows: clean IDE-style line icons + wash only on live/failed */
.step { position:relative; border-radius:5px; overflow:hidden }
.step.has-wash.running { background:color-mix(in srgb,var(--blue) var(--wash-live),transparent) }
.step.has-wash.asking { background:color-mix(in srgb,var(--amber) var(--wash-live),transparent) }
.step.has-wash.failed { background:color-mix(in srgb,var(--bad) var(--wash-bad),transparent) }
.step.has-wash::before { content:""; position:absolute; left:0; top:4px; bottom:4px; width:2.5px; border-radius:2px; background:var(--tone-edge,var(--blue)); pointer-events:none }
.step.has-wash.asking::before { --tone-edge:var(--amber) }
.step.has-wash.failed::before { --tone-edge:var(--bad) }
.row { width:100%; min-height:var(--height); padding:3px 6px 3px 7px; gap:6px }
.cat-icon { width:16px; height:16px; display:inline-flex; align-items:center; justify-content:center; flex:none; color:var(--h) }
.cat-title { font-size:12px; font-weight:600; color:var(--fg); white-space:nowrap; flex:none; max-width:96px; overflow:hidden; text-overflow:ellipsis }
.row-summary { color:var(--muted); flex:1; min-width:0 }
.file-path { display:inline-flex; align-items:baseline; flex:1; min-width:0; overflow:hidden }
.file-path .dir { color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:0 1000 auto; min-width:0 }
.file-path .base { color:var(--fg); font-weight:600; white-space:nowrap; flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis }

/* Pills, diff blocks, and high-contrast status glyphs */
.pill { display:inline-flex; align-items:center; height:18px; padding:0 6px; border-radius:999px; font-size:11px; font-weight:700; font-variant-numeric:tabular-nums; white-space:nowrap; flex:none }
.pill.add { color:var(--ok); background:color-mix(in srgb,var(--ok) var(--tile-alpha),transparent) }
.pill.remove,.pill.bad { color:var(--bad); background:color-mix(in srgb,var(--bad) var(--tile-alpha),transparent) }
.pill.warn { color:var(--amber); background:color-mix(in srgb,var(--amber) var(--tile-alpha),transparent) }
.pill.muted { color:var(--muted); background:var(--surface2) }
.numbers { font-size:11.5px; font-weight:700; font-variant-numeric:tabular-nums; display:inline-flex; gap:4px; white-space:nowrap }
.add { color:var(--ok) } .remove { color:var(--bad) }
.blocks { display:inline-flex; gap:2px; align-items:center }
.blocks i { background:currentColor; width:5px; height:8px; border-radius:1.5px; display:block }
.none { color:var(--line) }
.disc-box { width:15px; height:15px; display:inline-flex; align-items:center; justify-content:center; flex:none }
.glyph-completed { color:var(--ok) }
.glyph-failed { color:var(--bad) }
.glyph-asking,.glyph-unknown { color:var(--amber) }

/* Detail cards */
.detail { margin:2px 4px 4px 8px; padding:8px; border-radius:8px; background:var(--surface1); border:1px solid var(--line); display:flex; flex-direction:column; gap:6px; overflow-wrap:anywhere }
.detail-meta { flex-wrap:wrap; gap:6px }
.detail-empty { margin:0; color:var(--muted) }
.frame { border:1px solid var(--line); border-radius:6px; overflow:hidden; background:var(--bg) }
.frame>small { background:var(--surface1); border-bottom:1px solid var(--line); padding:3px 8px }
.frame pre { white-space:pre-wrap; overflow-wrap:anywhere; margin:0; padding:6px 8px; font-size:11.5px; max-height:240px; overflow:auto }
pre.error { color:var(--bad) }
small { display:block; color:var(--muted) }

/* Category color strength: attenuate category hues/bars only, never primary text or focus */
main:not(.full) .step.completed .cat-icon,main:not(.full) .step.canceled .cat-icon,main:not(.full) .summary.tone-completed:not(.is-open) .look-bar,main:not(.full) .summary.tone-completed:not(.is-open) .fold-tile { opacity:var(--strength); transition:opacity .12s ease }
main:not(.full) .step:hover .cat-icon,main:not(.full) .step.is-open .cat-icon,main:not(.full) .summary:hover .look-bar,main:not(.full) .summary:hover .fold-tile { opacity:1 }

/* Running loaders */
.curve-loader { display:block; flex:none; color:currentColor }
.disc-box .curve-loader { color:var(--blue) }
.curve-track { opacity:.12 }
.curve-tail { opacity:.28; stroke-dasharray:28 72 }
.curve-glow { opacity:.65; stroke-dasharray:14 86 }
.curve-head { opacity:1; stroke-dasharray:4 96 }
.curve-tail,.curve-glow,.curve-head { animation:curve-orbit 1.25s linear infinite }
.curve-loader[data-curve=rose] { animation:rotate 10s linear infinite }
.curve-loader[data-curve=rose] .curve-tail,.curve-loader[data-curve=rose] .curve-glow,.curve-loader[data-curve=rose] .curve-head { animation-duration:1.7s }
.loader { position:relative; display:inline-block; width:13px; height:13px; vertical-align:middle; color:var(--blue) }
.spinner { border:2px solid color-mix(in srgb,var(--blue) 28%,transparent); border-top-color:var(--blue); border-right-color:var(--blue); border-radius:50%; animation:rotate .8s linear infinite }
.sparkle { background:var(--blue); clip-path:polygon(50% 0,65% 35%,100% 50%,65% 65%,50% 100%,35% 65%,0 50%,35% 35%); animation:pulse .75s alternate infinite }
.orb { border-radius:50%; background:radial-gradient(circle at 30% 25%,var(--fg),var(--blue) 65%); animation:pulse 1.1s alternate infinite }
.snake { border:3px dotted var(--blue); border-left-color:transparent; border-radius:50%; animation:rotate 1s steps(8) infinite }
.matrix { background:repeating-linear-gradient(0deg,var(--blue) 0 2px,transparent 2px 4px); mask:repeating-linear-gradient(90deg,black 0 2px,transparent 2px 4px); animation:fall .5s steps(4) infinite }
@keyframes curve-orbit { from { stroke-dashoffset:0 } to { stroke-dashoffset:-100 } }
@keyframes rotate { to { transform:rotate(360deg) } }
@keyframes pulse { to { transform:scale(.58); opacity:.55 } }
@keyframes fall { to { background-position:0 4px } }
@media(prefers-reduced-motion:reduce) { .loader,.curve-loader,.curve-tail,.curve-glow,.curve-head { animation:none !important } .icon-btn:active:not(:disabled) { transform:none } }
@media(max-width:349px) {
  .file-count,.uncounted,.blocks { display:none }
  .card-status { flex-direction:column-reverse; align-items:flex-end; gap:2px }
}
@media(max-width:309px) { .model-tag { display:none } }
@media(max-width:299px) { main { padding-inline:6px } .topbar { margin-inline:-6px; padding-inline:6px } .cat-title,.look-bar,.chip-full { display:none } .chip-short { display:inline } }
@media(max-width:255px) { nav,.row,header,.summary,.card-toggle { gap:4px } .chip { padding-inline:4px } .row-right time { display:none } }
@media(max-width:239px) { .nav-summary { display:none } }
`
