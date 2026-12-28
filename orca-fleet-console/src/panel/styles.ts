export const CSS = `
:root {
  color-scheme:dark; --bg:var(--orca-background,#15171c); --fg:var(--orca-foreground,#e4e8ef);
  --amber:#fbbf24; --blue:#79b7ff; --bad:#fb8798; --ok:#34d399;
  --line:var(--orca-border,color-mix(in srgb,var(--fg) 14%,var(--bg)));
  --sub:color-mix(in srgb,var(--fg) 72%,var(--bg)); --hover:color-mix(in srgb,var(--fg) 8%,var(--bg));
  --pad:10px;
}
html.light {
  color-scheme:light; --bg:var(--orca-background,#fff); --fg:var(--orca-foreground,#191d26);
  --amber:#934508; --blue:#1d4ed8; --bad:#be123c; --ok:#047857;
}
* { box-sizing:border-box; min-width:0 }
[hidden] { display:none !important }
body { margin:0; color:var(--fg); background:var(--bg); font:12px/1.45 var(--orca-font-sans,system-ui,sans-serif) }
#fleet { container-type:inline-size; height:100vh; display:flex; flex-direction:column }
button,input { font:inherit; color:inherit; background:none; border:none }
button { border-radius:5px; cursor:pointer; padding:3px 5px; min-height:28px; display:flex; align-items:center; justify-content:center; gap:5px; white-space:nowrap }
button:disabled { cursor:default }
button:hover:not(:disabled),li:hover { background:var(--hover); color:var(--fg) }
li:has(:focus-visible) { background:color-mix(in srgb,var(--blue) 13%,var(--bg)) }
li.opening { opacity:.72; transition:opacity .12s }
button:focus-visible,label:focus-within { outline:2px solid var(--orca-ring,var(--blue)); outline-offset:-2px }
header { padding:6px var(--pad) 9px; border-bottom:1px solid var(--line) }
nav,.tools,.heading,label,li,.context,.details { display:flex; align-items:center; gap:6px }
nav { justify-content:space-between; margin-bottom:5px }
nav button { color:var(--sub) }
nav b,time,.details { font-variant-numeric:tabular-nums }
nav button:not(:disabled) b { color:var(--fg) }
nav button:first-child:not(:disabled) b { color:var(--amber) }
nav button:last-child:not(:disabled) b { color:var(--blue) }
.tools { color:var(--sub) }
label { flex:1; padding:0 7px; border:1px solid var(--line); border-radius:6px }
input { outline:none; height:28px; width:100%; color:var(--fg) }
input::placeholder,.context,.details,time,p,.heading b,li>button:not(.jump) { color:var(--sub) }
[role=status]:not(:empty) { color:var(--sub); overflow-wrap:anywhere }
header [role=status]>div:not(:empty) { padding-top:5px }
.toast { position:fixed; left:50%; bottom:10px; transform:translateX(-50%); max-width:calc(100% - 20px); padding:5px 10px; border-radius:999px; background:color-mix(in srgb,var(--bg) 90%,var(--fg) 10%); border:1px solid var(--line); box-shadow:0 4px 14px rgba(0,0,0,.28); font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; pointer-events:none; z-index:10 }
.toast:empty { display:none }
.error { color:var(--bad) !important }
#undo button { display:inline; text-decoration:underline; color:var(--fg) }
main { min-height:0; overflow:auto; padding:0 var(--pad) 12px; scrollbar-width:thin }
p { margin:28px auto; text-align:center; line-height:1.8 }
p strong { color:var(--fg) }
.sync-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; margin:36px auto; color:var(--sub); text-align:center }
.sync-empty .curve-loader { color:var(--blue) }
.curve-track { opacity:.12 }
.curve-tail { opacity:.28; stroke-dasharray:28 72 }
.curve-glow { opacity:.65; stroke-dasharray:14 86 }
.curve-head { opacity:1; stroke-dasharray:4 96 }
@media (prefers-reduced-motion: no-preference) {
  .curve-tail,.curve-glow,.curve-head { animation:curve-orbit 1.25s linear infinite }
  .curve-loader[data-curve=rose] { animation:curve-spin 10s linear infinite }
  .curve-loader[data-curve=rose] .curve-tail,.curve-loader[data-curve=rose] .curve-glow,.curve-loader[data-curve=rose] .curve-head { animation-duration:1.7s }
}
@keyframes curve-orbit { from { stroke-dashoffset:0 } to { stroke-dashoffset:-100 } }
@keyframes curve-spin { to { transform:rotate(360deg) } }
.heading { padding:7px 0 3px; justify-content:space-between }
.heading button:first-child { justify-content:start; padding-left:0 }
.heading button+button { color:var(--sub) }
[aria-expanded=true] svg { transform:rotate(90deg) }
ul { padding:0; margin:0; list-style:none }
li { --tone:var(--sub); display:grid; grid-template-columns:minmax(0,1fr) auto; gap:0; border-bottom:1px solid var(--line); border-radius:5px }
.needs_you { --tone:var(--amber) } .running { --tone:var(--blue) } .failure { --tone:var(--bad) } .success { --tone:var(--ok) }
.jump { display:grid; grid-template-columns:24px minmax(0,1fr) auto; gap:3px 6px; text-align:left; padding:8px 4px }
.jump>* { pointer-events:none }
.jump:hover:not(:disabled) { background:none }
.jump strong { font-size:13px; font-weight:600 }
.jump time { max-width:94px; font-size:11px }
.context,.details { grid-column:2/-1; gap:5px }
.details,small { font-size:11px }
small { background:var(--hover); padding:0 3px; border-radius:3px; flex-shrink:0 }
.reason { color:var(--tone); font-weight:600; flex-shrink:0; max-width:100% }
.reason::before { content:""; display:inline-block; width:6px; height:6px; margin-right:5px; border-radius:50%; background:currentColor; vertical-align:1px }
.running .reason { display:inline-flex; align-items:center; gap:5px }
.running .reason::before { display:none }
.context,.details,strong,time,button span,nav b { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
li>button:not(.jump),.tools button { width:28px; height:28px; padding:0 }
li>button[data-action=remove]:hover { color:var(--bad) }
.response { grid-column:1/-1; padding-inline:4px }
.response:not(:empty) { padding-bottom:6px }
svg { flex:none }
.agent-avatar { display:block; border-radius:5px; color:var(--brand,var(--sub)); background:color-mix(in srgb,currentColor 9%,transparent); padding:2px }
[data-brand=pi],[data-brand=codeium],[data-brand=windsurf] { --brand:#63D5B1 }
[data-brand=antigravity],[data-brand=qwen],[data-brand=omp] { --brand:#A78BFA }
[data-brand=claude],[data-brand=mistral] { --brand:#E5855B }
[data-brand=codex],[data-brand=deepseek],[data-brand=copilot],[data-brand=gemini] { --brand:#79b7ff }
[data-brand=orca],[data-brand=glm],[data-brand=trae] { --brand:#38BDF8 }
[data-brand=minimax] { --brand:#F472B6 }
[data-brand=mimo],[data-brand=aider] { --brand:#FB923C }
[data-brand=kilo] { --brand:#FACC15 }
html.light .agent-avatar { color:color-mix(in srgb,var(--brand,var(--sub)) 64%,#101828) }
@container (width < 335px) {
  header,main { padding-inline:5px }
  nav { gap:1px }
  nav button { font-size:11px; padding-inline:2px }
  .jump { gap:2px 4px; padding-inline:2px; grid-template-columns:20px minmax(0,1fr) auto }
  .jump time { max-width:68px }
  .context small:not(:last-child) { display:none }
}
@container (335px <= width <= 480px) {
  header,main { padding-inline:8px }
  .jump { padding-block:7px }
}
@container (width > 480px) {
  header,main { padding-inline:14px }
  .jump { padding-block:10px }
}
`
