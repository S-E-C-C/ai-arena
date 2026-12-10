// AI Arena — coverage & cost overview page logic.
//
// Data-driven: fetches the already-built gallery manifest (tasks.json) at load and derives
// everything from it, so the page stays in sync with submissions without regeneration. Reads
// ONLY tasks.json (same first-hand source app.js uses); builds no state, no runtime deps.
//
// Two views: (1) a provider -> model -> effort coverage matrix over the three campaign tasks
// (Savannah / Tokyo / London), and (2) per-task horizontal cost bars (USD, high -> low), coloured
// by provider. Series palette = dataviz dark steps, validated against the Arena dark surface;
// the brand --accent is kept for interactive chrome only.

const TASKS = [
  { k: 'savannah-ecosystem', name: 'Savannah' },
  { k: 'tokyo-island', name: 'Tokyo' },
  { k: 'london-island', name: 'London' },
];
const EFF = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
const RANK = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4, '-': 5 };
// provider id -> display group; order mirrors scripts/lib (coverage-matrix). Gemini is a planned,
// possibly-empty group so an absent provider is shown as a gap rather than silently dropped.
const GROUPS = [
  { key: 'anthropic', name: 'Claude', vendor: 'Anthropic' },
  { key: 'openai', name: 'ChatGPT / GPT', vendor: 'OpenAI' },
  { key: 'google', name: 'Gemini', vendor: 'Google' },
  { key: 'xai', name: 'Grok', vendor: 'xAI' },
  { key: 'moonshotai', name: 'Kimi', vendor: 'Moonshot AI' },
  { key: 'cursor', name: 'Cursor', vendor: 'Cursor' },
];
const PNAME = { anthropic: 'Anthropic', openai: 'OpenAI', xai: 'xAI', moonshotai: 'Moonshot', cursor: 'Cursor', google: 'Google' };
const cvar = (p) => `var(--c-${p})`;
const effTitle = (e) => EFF[e] || e;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let MANIFEST = [];
let BY_ID = {};
let DATA = {}; // DATA[provider][model] = { minOrder, clients:Set, efforts: { eff: { taskId: costUsd|null } } }
let activeProv = new Set();

function ingest(manifest) {
  BY_ID = Object.fromEntries(manifest.map((t) => [t.id, t]));
  DATA = {};
  for (const task of manifest) {
    for (const s of task.submissions || []) {
      const prov = s.provider || '?';
      const model = s.model || s.modelId || '?';
      const eff = s.effort || '-';
      const d = ((DATA[prov] ||= {})[model] ||= { minOrder: Infinity, clients: new Set(), efforts: {} });
      d.minOrder = Math.min(d.minOrder, typeof s.order === 'number' ? s.order : 999);
      d.clients.add(s.client || '?');
      (d.efforts[eff] ||= {})[task.id] = (typeof s.costUsd === 'number' ? s.costUsd : null);
    }
  }
}

// efforts of a model that have at least one of the three campaign tasks, sorted max -> low.
function campaignEfforts(prov, model) {
  const effs = DATA[prov][model].efforts;
  return Object.keys(effs)
    .filter((e) => TASKS.some((t) => effs[e][t.k] !== undefined))
    .sort((a, b) => RANK[b] - RANK[a]);
}

/* ------------------------------ coverage matrix ------------------------------ */
function renderCoverage() {
  const body = document.getElementById('ov-cov-body');
  const rows = [];
  for (const g of GROUPS) {
    const models = DATA[g.key] || {};
    const entries = Object.keys(models)
      .map((m) => ({ m, effs: campaignEfforts(g.key, m) }))
      .filter((x) => x.effs.length)
      .sort((a, b) => models[a.m].minOrder - models[b.m].minOrder || a.m.localeCompare(b.m));
    if (!entries.length) {
      rows.push(`<tr class="ov-empty"><th class="prov" style="--pc:${cvar(g.key)}">${esc(g.name)}<span class="ov-vendor">${esc(g.vendor)}</span></th><td colspan="5">— 尚無提交 (no submissions yet) —</td></tr>`);
      continue;
    }
    const provRows = entries.reduce((n, x) => n + x.effs.length, 0);
    const clients = [...new Set(entries.flatMap((x) => [...models[x.m].clients]))].filter((c) => c && c !== '?');
    let provDone = false;
    for (const { m, effs } of entries) {
      effs.forEach((e, i) => {
        let h = '';
        if (!provDone) {
          h += `<th class="prov" rowspan="${provRows}" style="--pc:${cvar(g.key)}">${esc(g.name)}<span class="ov-vendor">${esc(g.vendor)}${clients.length ? ` · ${esc(clients.join(', '))}` : ''}</span></th>`;
          provDone = true;
        }
        if (i === 0) h += `<td class="model" rowspan="${effs.length}">${esc(m)}</td>`;
        h += `<td class="eff">${effTitle(e)}</td>`;
        for (const t of TASKS) {
          const v = DATA[g.key][m].efforts[e][t.k];
          if (v === undefined) {
            h += '<td></td>';
          } else {
            const title = v === null ? '已測（訂閱／無計價 token）' : `$${v.toFixed(2)} · estimated API-equiv`;
            h += `<td class="yes" title="${esc(title)}">✅</td>`;
          }
        }
        rows.push(`<tr>${h}</tr>`);
      });
    }
  }
  body.innerHTML = rows.join('');

  // notes: Gemini (or any empty group) is derived; specific held/no-deliverable cells live in the
  // committed coverage-matrix.md so this auto-updating page does not carry campaign state that can go stale.
  const emptyGroups = GROUPS.filter((g) => !DATA[g.key] || !Object.keys(DATA[g.key]).length).map((g) => g.name);
  const notes = [];
  if (emptyGroups.length) notes.push(`<li><b>${esc(emptyGroups.join('、'))}</b> — 整個 provider 尚無提交（最大的空缺）。</li>`);
  notes.push('<li>部分空格為<b>尚未執行</b>；少數為特例（撞輸出上限無成品、或對帳保留未上架）。逐格原因見 repo 的 <code>coverage-matrix.md</code>。</li>');
  const hasLegacy = MANIFEST.some((t) => !TASKS.some((x) => x.k === t.id) && (t.submissions || []).length);
  if (hasLegacy) notes.push('<li>另有 legacy smoke task（<code>spinning-cube</code>、<code>bouncing-balls</code>）僅部分早期 model 有提交，未列入上方三個主 task。</li>');
  document.getElementById('ov-cov-notes').innerHTML = `<b>缺口：</b>${notes.join('')}`;
}

/* ------------------------------ cost charts ------------------------------ */
function costData(taskId) {
  return (BY_ID[taskId]?.submissions || [])
    .filter((s) => typeof s.costUsd === 'number')
    .map((s) => ({ label: `${s.model || s.modelId} (${effTitle(s.effort)})`, cost: s.costUsd, p: s.provider || '?', m: s.metrics || null }))
    .sort((a, b) => b.cost - a.cost);
}
function uncostableConfigs() {
  const seen = new Map();
  for (const t of TASKS) {
    for (const s of BY_ID[t.k]?.submissions || []) {
      const key = `${s.model || s.modelId} (${effTitle(s.effort)})`;
      if (!seen.has(key)) seen.set(key, false);
      if (typeof s.costUsd === 'number') seen.set(key, true);
    }
  }
  return [...seen.entries()].filter(([, costed]) => !costed).map(([k]) => k);
}
function niceAxis(max) {
  const step = max <= 5 ? 1 : max <= 20 ? 5 : max <= 60 ? 10 : 20;
  const amax = Math.max(step, Math.ceil(max / step) * step);
  const ticks = [];
  for (let v = 0; v <= amax + 1e-9; v += step) ticks.push(+v.toFixed(2));
  return { amax, ticks, step };
}

function providersWithCost() {
  const set = new Set();
  for (const t of TASKS) for (const s of BY_ID[t.k]?.submissions || []) if (typeof s.costUsd === 'number') set.add(s.provider || '?');
  return GROUPS.map((g) => g.key).filter((k) => set.has(k));
}

function renderLegend() {
  const el = document.getElementById('ov-plegend');
  el.innerHTML = '';
  for (const k of providersWithCost()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', 'true');
    b.innerHTML = `<span class="sw" style="background:${cvar(k)}"></span>${esc(PNAME[k] || k)}`;
    b.addEventListener('click', () => {
      if (activeProv.has(k)) activeProv.delete(k); else activeProv.add(k);
      b.setAttribute('aria-pressed', activeProv.has(k) ? 'true' : 'false');
      applyFilter();
    });
    el.appendChild(b);
  }
}
function applyFilter() {
  document.querySelectorAll('.ov-bar[data-p]').forEach((r) => r.classList.toggle('ov-hidden', !activeProv.has(r.dataset.p)));
  document.querySelectorAll('tr[data-p]').forEach((r) => r.classList.toggle('ov-hidden', !activeProv.has(r.dataset.p)));
}

function renderCharts() {
  activeProv = new Set(providersWithCost());
  const host = document.getElementById('ov-charts');
  host.innerHTML = '';
  for (const t of TASKS) {
    const data = costData(t.k);
    const sec = document.createElement('section');
    sec.className = 'ov-chart';
    sec.style.setProperty('--lw', '176px');
    if (!data.length) {
      sec.innerHTML = `<h3>${esc(t.name)}</h3><p class="cap">尚無可計價 config。</p>`;
      host.appendChild(sec);
      continue;
    }
    const { amax, ticks, step } = niceAxis(Math.max(...data.map((d) => d.cost)));
    const grid = `repeating-linear-gradient(90deg,var(--border),var(--border) 1px,transparent 1px,transparent ${(step / amax * 100).toFixed(4)}%)`;
    let h = `<h3>${esc(t.name)} <span style="color:var(--muted);font-weight:400;font-size:11.5px">· ${data.length} 個可計價 config</span></h3>`;
    h += `<div class="ov-axis"><div></div><div class="ov-axis-plot">${ticks.map((v) => `<span style="left:${(v / amax * 100).toFixed(2)}%">$${v}</span>`).join('')}</div><div></div></div>`;
    for (const d of data) {
      const w = Math.max(0.6, d.cost / amax * 100);
      const mt = d.m || {};
      const tn = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : '');
      const parts = ['inputTokens', 'outputTokens', 'cachedInputTokens'].filter((k) => typeof mt[k] === 'number');
      const tot = typeof mt.totalTokens === 'number' ? mt.totalTokens : (parts.length ? parts.reduce((s, k) => s + mt[k], 0) : null);
      h += `<div class="ov-bar" data-p="${esc(d.p)}" data-label="${esc(d.label)}" data-prov="${esc(PNAME[d.p] || d.p)}" data-cost="${d.cost.toFixed(2)}" data-inp="${tn(mt.inputTokens)}" data-out="${tn(mt.outputTokens)}" data-cached="${tn(mt.cachedInputTokens)}" data-total="${tn(tot)}">`
        + `<div class="ov-bl" title="${esc(d.label)}">${esc(d.label)}</div>`
        + `<div class="ov-plot" style="background-image:${grid}"><div class="ov-fill" style="width:${w.toFixed(2)}%;background:${cvar(d.p)}"></div></div>`
        + `<div class="ov-bv">$${d.cost.toFixed(2)}</div></div>`;
    }
    sec.innerHTML = h;
    host.appendChild(sec);
  }

  // table view (relief + accessibility)
  const th = document.getElementById('ov-tables');
  th.innerHTML = '';
  for (const t of TASKS) {
    const data = costData(t.k);
    let h = `<table class="ov-ct"><caption>${esc(t.name)} — 成本 (USD)，高→低</caption><thead><tr><th>Model (Effort)</th><th>Provider</th><th class="n">Cost (USD)</th></tr></thead><tbody>`;
    for (const d of data) h += `<tr data-p="${esc(d.p)}"><td>${esc(d.label)}</td><td>${esc(PNAME[d.p] || d.p)}</td><td class="n">$${d.cost.toFixed(2)}</td></tr>`;
    h += '</tbody></table>';
    const div = document.createElement('div');
    div.innerHTML = h;
    th.appendChild(div);
  }

  const uncostable = uncostableConfigs();
  const cn = [];
  if (uncostable.length) cn.push(`<li><b>未入成本圖</b>（已測但無可計價 token：訂閱 CLI 未回報、或舊模型已裁指標）：${esc(uncostable.join('、'))}。</li>`);
  cn.push('<li>回報 $0 的 config（如 Opus 4.6 Max）列於圖最底。</li>');
  document.getElementById('ov-cost-notes').innerHTML = cn.join('');
  renderLegend();
}

/* ------------------------------ interactions ------------------------------ */
function initTabs() {
  const tabs = [document.getElementById('ov-t1'), document.getElementById('ov-t2')];
  const panels = [document.getElementById('ov-p1'), document.getElementById('ov-p2')];
  function sel(i, push) {
    tabs.forEach((t, j) => t.setAttribute('aria-selected', j === i ? 'true' : 'false'));
    panels.forEach((p, j) => p.classList.toggle('on', j === i));
    if (push) location.hash = i === 1 ? 'cost' : 'coverage';
  }
  tabs[0].addEventListener('click', () => sel(0, true));
  tabs[1].addEventListener('click', () => sel(1, true));
  const apply = () => sel(location.hash.replace('#', '') === 'cost' ? 1 : 0, false);
  apply();
  window.addEventListener('hashchange', apply);
}
function initMode() {
  const c = document.getElementById('ov-mchart');
  const tb = document.getElementById('ov-mtable');
  const charts = document.getElementById('ov-charts');
  const tables = document.getElementById('ov-tables');
  c.addEventListener('click', () => { c.setAttribute('aria-pressed', 'true'); tb.setAttribute('aria-pressed', 'false'); charts.classList.remove('ov-hidden'); tables.classList.add('ov-hidden'); });
  tb.addEventListener('click', () => { tb.setAttribute('aria-pressed', 'true'); c.setAttribute('aria-pressed', 'false'); tables.classList.remove('ov-hidden'); charts.classList.add('ov-hidden'); });
}
function initTip() {
  const tip = document.getElementById('ov-tip');
  let cur = null;
  const num = (v) => (v && v !== '') ? esc(v) : '&mdash;';
  // place the card by the cursor, flipping to the other side near a viewport edge
  const place = (e) => {
    const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
    let x = e.clientX + pad, y = e.clientY + pad;
    if (x + w + 8 > window.innerWidth) x = e.clientX - w - pad;
    if (y + h + 8 > window.innerHeight) y = e.clientY - h - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  };
  document.addEventListener('mousemove', (e) => {
    const row = e.target.closest && e.target.closest('.ov-bar');
    if (!row || !row.dataset.label) { tip.style.display = 'none'; cur = null; return; }
    if (row !== cur) {                        // rebuild only when the hovered bar changes
      cur = row;
      const d = row.dataset;
      tip.innerHTML =
        `<div class="tip-title">${esc(d.label)}</div>`
        + `<div class="tip-meta">${esc(d.prov)} &middot; <span class="tip-cost">$${esc(d.cost)}</span></div>`
        + `<div class="tip-tokhead">Tokens used</div>`
        + `<dl class="tip-tokens">`
        + `<dt>Input</dt><dd>${num(d.inp)}</dd>`
        + `<dt>Output</dt><dd>${num(d.out)}</dd>`
        + `<dt>Cached</dt><dd>${num(d.cached)}</dd>`
        + `<dt class="tt">Total</dt><dd class="tt">${num(d.total)}</dd>`
        + `</dl>`;
      tip.style.display = 'block';
    }
    place(e);
  });
}

async function main() {
  try {
    const res = await fetch('tasks.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    MANIFEST = Array.isArray(json) ? json : (json.tasks || []);
  } catch (err) {
    document.getElementById('ov-cov-body').innerHTML = `<tr><td colspan="6" class="ov-status">載入 tasks.json 失敗：${esc(err.message)}</td></tr>`;
    document.getElementById('ov-charts').innerHTML = `<p class="ov-status">載入 tasks.json 失敗：${esc(err.message)}</p>`;
    return;
  }
  ingest(MANIFEST);
  renderCoverage();
  renderCharts();
  initTabs();
  initMode();
  initTip();
}
main();
