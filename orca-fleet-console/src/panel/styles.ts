export const CSS = `
:root {
  color-scheme:dark; --bg:var(--orca-background,#15171c); --fg:var(--orca-foreground,#e4e8ef);
  --amber:#fbbf24; --blue:#60a5fa; --bad:#fb7185; --ok:#34d399;
  --line:var(--orca-border,color-mix(in srgb,var(--fg) 14%,var(--bg)));
  --muted:color-mix(in srgb,var(--fg) 67%,var(--bg)); --hover:color-mix(in srgb,var(--fg) 8%,var(--bg));
  --mono:var(--orca-font-mono,ui-monospace,monospace); --pad:8px;
}
html.light {
  color-scheme:light; --bg:var(--orca-background,#fff); --fg:var(--orca-foreground,#191d26);
  --amber:#a24c08; --blue:#1d4ed8; --bad:#be123c; --ok:#047857;
}
* { box-sizing:border-box }
body { margin:0; color:var(--fg); background:var(--bg); font:12px/1.45 var(--orca-font-sans,system-ui,sans-serif) }
#fleet { container-type:inline-size; height:100vh; display:flex; flex-direction:column }
button,input { font:inherit; color:inherit; background:none; border:none; min-width:0 }
button { border-radius:5px; cursor:pointer; padding:3px 5px; min-height:26px; display:flex; align-items:center; justify-content:center; gap:4px; white-space:nowrap }
button:disabled { cursor:default }
button:hover:not(:disabled),button[aria-pressed=true],li:hover { background:var(--hover); color:var(--fg) }
button:focus-visible,label:focus-within { outline:2px solid var(--orca-ring,var(--blue)); outline-offset:-2px }
header { padding:var(--pad); border-bottom:1px solid var(--line) }
.filters,.tools,.line,.heading,label,li { display:flex; align-items:center; gap:4px }
.filters { flex-wrap:wrap; gap:2px; margin-bottom:6px }
.filters button { flex:1; border-radius:20px; padding-inline:4px; color:var(--muted) }
.filters b,time { font-variant-numeric:tabular-nums }
.tools { color:var(--muted); gap:2px }
label { flex:1; min-width:48px; padding:0 6px; border:1px solid var(--line); border-radius:5px; margin-right:3px }
input { outline:none; height:26px; width:100%; color:var(--fg) }
input::placeholder,code,small,.project,.branch,time,p,li>button:not(.jump),.heading b { color:var(--muted) }
[role=status]>div:not(:empty) { padding-top:5px; color:var(--muted) }
#undo button { display:inline; text-decoration:underline; color:var(--fg) }
main { overflow:auto; padding:0 var(--pad) 12px; scrollbar-width:thin }
main[aria-busy=true] p { display:none }
p { margin:28px auto; text-align:center; line-height:1.8 }
.heading { padding:7px 0 3px; justify-content:space-between }
.heading button:first-child { justify-content:start; padding-left:0 }
.heading button+button { color:var(--muted) }
[aria-expanded=true] svg { transform:rotate(90deg) }
ul { padding:0; margin:0; list-style:none }
li { --tone:var(--muted); gap:0; border-bottom:1px solid var(--line) }
.needs_you { --tone:var(--amber) } .running { --tone:var(--blue) } .failure { --tone:var(--bad) } .success { --tone:var(--ok) }
.jump { flex:1; display:block; text-align:left; padding:6px 4px }
#fleet[data-density=standard] .jump { padding-block:10px }
.jump:hover:not(:disabled) { background:none }
.line { gap:5px; overflow:hidden }
i { width:6px; height:6px; border-radius:50%; background:var(--tone); flex:none }
@media(prefers-reduced-motion:no-preference) { .running i { animation:pulse 2s ease-in-out infinite } }
@keyframes pulse { 50% { opacity:.42 } }
strong,code,.title,.branch,.reason { overflow:hidden; text-overflow:ellipsis }
strong { font-weight:600; min-width:0 }
.line strong { flex:1 }
small,code,.branch { font-size:11px }
code,.branch { font-family:var(--mono); max-width:26% }
small { background:var(--hover); padding:0 3px; border-radius:3px }
time { margin-left:auto; font-size:11px }
.detail { padding-left:11px; margin-top:2px }
.reason { color:var(--tone); flex-shrink:0; max-width:100% }
.branch { margin-left:auto }
svg { flex:none }
@container (width < 335px) {
  .project,.branch { display:none }
  header,main { padding-inline:4px }
  .line { gap:3px } .filters button,.tools button { padding-inline:3px }
  .filters { font-size:11px }
}
@container (width > 480px) {
  .line { gap:8px } .detail { padding-left:14px }
  .branch,code { max-width:35% } .jump { padding-block:9px }
  header,main { padding-inline:14px }
}
`
