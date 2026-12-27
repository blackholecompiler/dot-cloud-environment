const stages = ['Baseline', 'Short gap', 'Next day', 'Revocation'];
const letters = 'ABCD';
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function dashboard(rows) {
  const last = rows.at(-1);
  const next = letters[rows.length];
  const steps = stages.map((stage, i) => {
    const row = rows[i];
    const state = row ? (i === 3 ? 'alert' : 'saved') : i === rows.length ? 'current' : '';
    return `<li class="${state}" id="trial-${letters[i]}"><b>${letters[i]}</b><div><strong>${stage}</strong>
      <small>${row ? escape(row.created).replace('T', ' ').replace('Z',' UTC') : i === 3 ? 'Should be blocked' : state ? 'Up next' : 'Pending'}</small></div>
      ${row ? '<code>' + escape(row.receipt) + '</code>' : ''}</li>`;
  }).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Session trial · Dot News</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6f7;color:#172734;font:16px/1.5 system-ui,sans-serif}
header{background:#122736;color:white}nav,main{max-width:980px;margin:auto;padding:20px 24px}
nav,.line,li{display:flex;align-items:center;gap:14px}nav{justify-content:space-between;font-size:14px}
nav strong{font-size:18px}nav strong:before{content:"";display:inline-block;background:#5addbd;width:12px;height:12px;border-radius:50%;margin-right:9px}
nav span{color:#b7d4da}main{padding-top:48px}h1{font-size:clamp(30px,5vw,44px);line-height:1.15;letter-spacing:-.04em;margin:0}
p,small,footer{color:#506373}p{margin:10px 0 28px}.grid{display:grid;grid-template-columns:1.25fr 1fr;gap:20px}
section{background:white;border:1px solid #dfe5e9;border-radius:16px;padding:24px}
h2{font-size:19px;margin:0}.line{justify-content:space-between;margin-bottom:12px}.line span{font-size:13px;font-weight:600;background:#e1f4ef;padding:4px 10px;border-radius:20px;color:#09644f}
ol{list-style:none;padding:0;margin:0}li{min-height:84px;border-top:1px solid #edf0f2;flex-wrap:wrap;padding:12px 0}
li b{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#eef1f4;color:#536879}
.saved b{background:#d7f7ec;color:#06664d}.current b{background:#153b50;color:white}.alert b{background:#ffe5cf;color:#983b00}
small,label{display:block;font-size:13px}code{font:14px monospace;user-select:all;overflow-wrap:anywhere}li code{margin-left:auto}
aside{padding:14px;margin:16px 0;background:#f3f6f8;border-radius:8px}aside code{font-size:17px}
input,select,button{padding:11px;width:100%;border-radius:8px;border:1px solid #bac8d1;background:white;color:inherit;font:inherit}
label{font-weight:600;margin:14px 0 5px}button{cursor:pointer;background:#096957;color:white;border:0;margin-top:20px;font-weight:650}button:hover{background:#075544}
footer{padding-top:20px;font-size:13px}li:target{background:#f0fbf7}
@media(max-width:800px){.grid{grid-template-columns:1fr}main{padding:28px 16px}section{padding:18px}nav{padding:16px}}
</style></head>
<body><header><nav><strong>Dot News</strong><span>Private experiment</span></nav></header>
<main><h1>Session trial</h1><p>Check whether a scheduled editor can return and continue the same record.</p>
<div class="grid"><section><div class="line"><h2>Trial history</h2><span>${rows.length} saved</span></div><ol>${steps}</ol></section>
<section><h2>Record a visit</h2><aside>${last ? '<small>Latest receipt · ' + escape(last.label) + '</small><code>' + escape(last.receipt) + '</code>' : 'No records yet. Start with A.'}</aside>
${next ? `<form method="post" action="/">
<label for="label">Trial label</label><select id="label" name="label"><option>${next}</option></select>
<label for="previous">Previous receipt</label><input id="previous" name="previous" maxlength="16" autocomplete="off" spellcheck="false" ${last ? 'required pattern="[0-9a-f]{16}"' : 'readonly'}>
<small>${last ? 'Copy the latest receipt shown above.' : 'Leave empty for the baseline.'}</small>
${next === 'D' ? '<p>Revoke access first. Saving D indicates a failed test.</p>' : ''}
<button>Save trial ${next}</button></form>` : '<strong>Unexpected write. Review access before continuing.</strong>'}
</section></div><footer>Synthetic data only · No Telegram connection · All times UTC</footer></main></body></html>`;
}
