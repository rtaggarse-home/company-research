/* Company Research dashboard — static, client-side, pulls live from GitHub. */

const GH_OWNER = "rtaggarse-home";
const GH_REPO = "company-research";
const GH_BRANCH = "main";
const RAW_BASE = `https://raw.githubusercontent.com/${GH_OWNER}/${GH_REPO}/${GH_BRANCH}/`;
const TREE_API = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/git/trees/${GH_BRANCH}?recursive=1`;
const EARNINGS_WINDOW_DAYS = 3;
const LANDING_TRIGGERS = ["EARN_PRE", "EARN_POST", "VOL"];

const CORS_PROXIES = [
  (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
];

const state = {
  tree: null,
  companies: new Map(), // ticker -> meta.json content
  industrySlugs: [],
  runsLog: [], // parsed rows from log/runs.csv
  latestLogDate: null,
  loaded: false,
  loadError: null,
  mapData: null, // computed once per session by loadMapData()
};

const priceCache = new Map(); // ticker -> {loading, data, error}

/* ---------------- utils ---------------- */

function escapeHtml(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "html") node.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else if (v != null) node.setAttribute(k, v);
    }
  }
  if (children) {
    for (const c of [].concat(children)) {
      if (c == null) continue;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
  }
  return node;
}

function fmtPct(x, digits = 1) {
  if (x == null || Number.isNaN(x)) return null;
  const sign = x > 0 ? "+" : "";
  return `${sign}${(x * 100).toFixed(digits)}%`;
}

function retClass(x) {
  if (x == null || Number.isNaN(x)) return "ret-na";
  return x >= 0 ? "ret-pos" : "ret-neg";
}

function dayDiff(dateStrA, dateStrB) {
  const a = Date.parse(dateStrA + "T00:00:00Z");
  const b = Date.parse(dateStrB + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b)) return Infinity;
  return Math.round((a - b) / 86400000);
}

function sortedRunDates(rows) {
  return rows.map((r) => r.date).filter(Boolean).sort();
}

function yahooSymbol(ticker) {
  return ticker.replace(/\./g, "-");
}

/* ---------------- GitHub data layer ---------------- */

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

async function fetchRawText(path) {
  const res = await fetch(RAW_BASE + path);
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.text();
}

async function fetchRawJSON(path) {
  return JSON.parse(await fetchRawText(path));
}

async function loadAll() {
  const tree = await fetchJSON(TREE_API);
  state.tree = tree.tree;

  const metaPaths = state.tree
    .filter((n) => /^companies\/[^/]+\/meta\.json$/.test(n.path))
    .map((n) => n.path);

  const industrySet = new Set();
  state.tree.forEach((n) => {
    const m = n.path.match(/^industries\/([^/]+)\/five-forces\.md$/);
    if (m) industrySet.add(m[1]);
  });
  state.industrySlugs = [...industrySet].sort();

  const metas = await Promise.all(
    metaPaths.map((p) =>
      fetchRawJSON(p).catch((err) => ({ __error: true, path: p, message: String(err) }))
    )
  );
  metas.forEach((m) => {
    if (!m.__error && m.ticker) state.companies.set(m.ticker, m);
  });

  try {
    const csvText = await fetchRawText("log/runs.csv");
    const parsed = Papa.parse(csvText, { header: true, skipEmptyLines: true });
    state.runsLog = parsed.data;
  } catch (err) {
    state.runsLog = [];
    state.loadError = state.loadError || String(err);
  }

  const dates = sortedRunDates(state.runsLog);
  state.latestLogDate = dates.length ? dates[dates.length - 1] : null;

  state.loaded = true;
}

/* ---------------- markdown document parsing ---------------- */

function parseDocument(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let title = null;
  let i = 0;
  if (lines[0] && lines[0].startsWith("# ")) {
    title = lines[0].slice(2).trim();
    i = 1;
  }
  const headerLines = [];
  while (i < lines.length && !/^##\s+/.test(lines[i])) {
    headerLines.push(lines[i]);
    i++;
  }
  const sections = [];
  let current = null;
  for (; i < lines.length; i++) {
    const m = lines[i].match(/^##\s+(.*)$/);
    if (m) {
      current = { heading: m[1].trim(), body: [] };
      sections.push(current);
    } else if (current) {
      current.body.push(lines[i]);
    }
  }
  sections.forEach((s) => (s.body = s.body.join("\n").trim()));
  return { title, headerMarkdown: headerLines.join("\n").trim(), sections };
}

function colorizeFiveForces(container) {
  container.querySelectorAll("table strong").forEach((strongEl) => {
    const t = strongEl.textContent.trim();
    if (t === "Low" || t === "Medium" || t === "High") {
      strongEl.classList.add(`force-${t}`);
    }
  });
}

function renderDocumentSections(sections) {
  const frag = document.createDocumentFragment();
  sections.forEach((s) => {
    if (/bull.?\/?.?bear/i.test(s.heading)) {
      frag.appendChild(renderBullBearCard(s));
    } else {
      const card = el("div", { class: "card" });
      card.appendChild(el("h2", {}, s.heading));
      const body = el("div", { class: "md-body", html: marked.parse(s.body || "_No content._") });
      card.appendChild(body);
      if (/five forces/i.test(s.heading)) colorizeFiveForces(body);
      frag.appendChild(card);
    }
  });
  return frag;
}

function renderBullBearCard(section) {
  const card = el("div", { class: "card" });
  card.appendChild(el("h2", {}, section.heading));
  const body = section.body;
  const bearIdx = body.search(/\*\*Bear case/i);
  let bullText = body, bearText = "";
  if (bearIdx !== -1) {
    bullText = body.slice(0, bearIdx).trim();
    bearText = body.slice(bearIdx).trim();
  }
  const grid = el("div", { class: "bullbear-grid" });
  const bullCard = el("div", { class: "bull-card" });
  bullCard.innerHTML = marked.parse(bullText || "_Not available._");
  const bearCard = el("div", { class: "bear-card" });
  bearCard.innerHTML = marked.parse(bearText || "_Not available._");
  grid.appendChild(bullCard);
  grid.appendChild(bearCard);
  card.appendChild(grid);
  return card;
}

/* ---------------- price service (Yahoo via CORS proxy) ---------------- */

// The upstream proxy/API is rate-limited, so price lookups for a page full of
// tickers are throttled through a small concurrency queue instead of firing
// all at once (which reliably triggers 429s — see the inline notes in
// loadPriceData for what was actually observed).
const PRICE_CONCURRENCY = 3;
const PRICE_STAGGER_MS = 300;
let activePriceRequests = 0;
const priceQueue = [];

function schedulePriceTask(task, { priority = false } = {}) {
  return new Promise((resolve, reject) => {
    const entry = { task, resolve, reject };
    if (priority) priceQueue.unshift(entry);
    else priceQueue.push(entry);
    pumpPriceQueue();
  });
}

function pumpPriceQueue() {
  while (activePriceRequests < PRICE_CONCURRENCY && priceQueue.length) {
    const { task, resolve, reject } = priceQueue.shift();
    activePriceRequests++;
    setTimeout(() => {
      task().then(resolve, reject).finally(() => {
        activePriceRequests--;
        pumpPriceQueue();
      });
    }, PRICE_STAGGER_MS);
  }
}

async function fetchThroughProxies(targetUrl) {
  let lastErr;
  for (const build of CORS_PROXIES) {
    try {
      const res = await fetch(build(targetUrl));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("all proxies failed");
}

function computeReturn(timestamps, closes, daysBack) {
  let latestIdx = -1;
  for (let i = closes.length - 1; i >= 0; i--) {
    if (closes[i] != null) { latestIdx = i; break; }
  }
  if (latestIdx === -1) return null;
  const latestClose = closes[latestIdx];
  const latestTs = timestamps[latestIdx];

  if (daysBack === "1d") {
    for (let i = latestIdx - 1; i >= 0; i--) {
      if (closes[i] != null) return latestClose / closes[i] - 1;
    }
    return null;
  }

  const targetTs = latestTs - daysBack * 86400;
  let bestIdx = -1;
  for (let i = 0; i <= latestIdx; i++) {
    if (closes[i] != null && timestamps[i] <= targetTs) bestIdx = i;
  }
  if (bestIdx === -1) {
    // not enough history
    return null;
  }
  return latestClose / closes[bestIdx] - 1;
}

async function loadPriceData(ticker, { priority = false } = {}) {
  if (priceCache.has(ticker)) return priceCache.get(ticker);
  const promise = schedulePriceTask(() => fetchPriceDataNow(ticker), { priority });
  priceCache.set(ticker, promise);
  return promise;
}

async function fetchPriceDataNow(ticker) {
  const sym = yahooSymbol(ticker);
  const result = { returns: {}, forwardPE: null, error: null };
  try {
    const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=1y&interval=1d`;
    const chartText = await fetchThroughProxies(chartUrl);
    const chart = JSON.parse(chartText);
    const r = chart.chart.result[0];
    const timestamps = r.timestamp;
    const closes = r.indicators.quote[0].close;
    result.returns["1d"] = computeReturn(timestamps, closes, "1d");
    result.returns["1w"] = computeReturn(timestamps, closes, 7);
    result.returns["1m"] = computeReturn(timestamps, closes, 30);
    result.returns["3m"] = computeReturn(timestamps, closes, 91);
    result.returns["1y"] = computeReturn(timestamps, closes, 365);
  } catch (err) {
    result.error = "price history unavailable";
  }
  try {
    const qsUrl = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${sym}?modules=defaultKeyStatistics`;
    const qsText = await fetchThroughProxies(qsUrl);
    const qs = JSON.parse(qsText);
    const stats = qs.quoteSummary.result[0].defaultKeyStatistics;
    result.forwardPE = stats.forwardPE && stats.forwardPE.raw != null ? stats.forwardPE.raw : null;
  } catch (err) {
    if (!result.error) result.error = "forward P/E unavailable";
  }
  return result;
}

function priceCellsPlaceholder() {
  return Array(6).fill('<td class="cell-num price-cell">…</td>').join("");
}

function refreshButtonCell(ticker) {
  return `<td><button type="button" class="refresh-btn" title="Refresh price data for ${escapeHtml(ticker)}">⟳</button></td>`;
}

function renderPriceCellsInto(row, ticker, { priority = false } = {}) {
  const cells = row.querySelectorAll("td.price-cell");
  cells.forEach((c) => {
    c.textContent = "…";
    c.className = "cell-num price-cell";
    c.title = "";
  });

  const btn = row.querySelector("button.refresh-btn");
  if (btn && !btn.dataset.wired) {
    btn.dataset.wired = "1";
    btn.addEventListener("click", () => {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add("spinning");
      priceCache.delete(ticker);
      renderPriceCellsInto(row, ticker, { priority: true }).finally(() => {
        btn.disabled = false;
        btn.classList.remove("spinning");
      });
    });
  }

  return loadPriceData(ticker, { priority }).then((data) => {
    const order = ["1d", "1w", "1m", "3m", "1y"];
    order.forEach((k, idx) => {
      const v = data.returns ? data.returns[k] : null;
      const pct = fmtPct(v);
      cells[idx].textContent = pct || "—";
      cells[idx].className = `cell-num price-cell ${retClass(v)}`;
      if (!pct) cells[idx].title = data.error || "not enough price history";
    });
    const peCell = cells[5];
    if (data.forwardPE != null) {
      peCell.textContent = data.forwardPE.toFixed(1) + "x";
      peCell.className = "cell-num price-cell";
    } else {
      peCell.textContent = "—";
      peCell.className = "cell-num price-cell ret-na";
      peCell.title = data.error || "forward P/E unavailable";
    }
  });
}

/* ---------------- shared helpers over state ---------------- */

function companyLatestRun(meta) {
  if (!meta.runs || !meta.runs.length) return null;
  return [...meta.runs].sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
}

function triggerChip(code) {
  const known = LANDING_TRIGGERS.includes(code);
  return `<span class="trigger-chip ${known ? "trigger-" + code : "trigger-other"}">${escapeHtml(code)}</span>`;
}

function companyLink(ticker, label) {
  return `<a class="ticker-link" href="#/company/${encodeURIComponent(ticker)}">${escapeHtml(label || ticker)}</a>`;
}

function buildLandingSection(triggerCode, title) {
  const now = state.latestLogDate;
  const items = [];
  for (const [ticker, meta] of state.companies.entries()) {
    const run = companyLatestRun(meta);
    if (!run || !run.triggers) continue;
    if (!run.triggers.includes(triggerCode)) continue;
    if (now && dayDiff(now, run.date) > EARNINGS_WINDOW_DAYS) continue;
    items.push({ ticker, meta, run });
  }
  items.sort((a, b) => (a.run.date < b.run.date ? 1 : -1));

  const block = el("div", { class: "section-block" });
  block.appendChild(
    el("h3", { class: "section-heading" }, [
      title,
      el("span", { class: "count-pill" }, String(items.length)),
    ])
  );
  const table = el("table", { class: "data-table" });
  table.innerHTML = `
    <thead><tr>
      <th>Ticker</th><th>Name</th><th>Industry</th><th>Trigger date</th>
      <th>1D</th><th>1W</th><th>1M</th><th>3M</th><th>1Y</th><th>Fwd P/E</th><th></th>
    </tr></thead>
    <tbody></tbody>
  `;
  const tbody = table.querySelector("tbody");
  if (!items.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="11">No companies triggered within the last ${EARNINGS_WINDOW_DAYS} days.</td></tr>`;
  } else {
    items.forEach(({ ticker, meta, run }) => {
      const row = el("tr");
      row.innerHTML = `
        <td>${companyLink(ticker)}</td>
        <td class="cell-dim">${escapeHtml(meta.name || "")}</td>
        <td class="cell-dim">${escapeHtml(meta.industry || "")}</td>
        <td class="cell-dim">${escapeHtml(run.date)}</td>
        ${priceCellsPlaceholder()}
        ${refreshButtonCell(ticker)}
      `;
      tbody.appendChild(row);
      renderPriceCellsInto(row, ticker);
    });
  }
  block.appendChild(table);
  return block;
}

/* ---------------- views ---------------- */

function setView(node) {
  const view = document.getElementById("view");
  view.innerHTML = "";
  view.appendChild(node);
}

function viewLoading(msg) {
  setView(el("div", { class: "loading" }, msg || "Loading…"));
}

function viewError(msg) {
  setView(el("div", { class: "error-box" }, msg));
}

function renderDashboard() {
  const root = el("div");
  root.appendChild(el("h1", { class: "page-title" }, "Dashboard"));
  root.appendChild(
    el("p", { class: "page-subtitle" }, "Live view of rtaggarse-home/company-research, pulled from GitHub.")
  );

  const companyCount = state.companies.size;
  const industryCount = state.industrySlugs.length;
  const realRuns = state.runsLog.filter((r) => state.companies.has(r.ticker));

  const statGrid = el("div", { class: "stat-grid" });
  [
    [companyCount, "Companies tracked"],
    [industryCount, "Industries covered"],
    [state.latestLogDate || "—", "Latest run date"],
    [realRuns.length, "Logged company-runs"],
  ].forEach(([value, label]) => {
    statGrid.appendChild(
      el("div", { class: "stat-card" }, [
        el("div", { class: "stat-value" }, String(value)),
        el("div", { class: "stat-label" }, label),
      ])
    );
  });
  root.appendChild(statGrid);

  root.appendChild(buildLandingSection("EARN_PRE", "Upcoming Earnings"));
  root.appendChild(buildLandingSection("EARN_POST", "Recent Earnings"));
  root.appendChild(buildLandingSection("VOL", "Big Movers"));

  root.appendChild(renderActivityTimeline());
  root.appendChild(renderTriggerBreakdown());

  setView(root);
}

function renderActivityTimeline() {
  const block = el("div", { class: "section-block" });
  block.appendChild(el("h3", { class: "section-heading" }, "Runs per day (last 30 logged days)"));

  const byDate = new Map();
  state.runsLog.forEach((r) => {
    if (!r.date) return;
    byDate.set(r.date, (byDate.get(r.date) || 0) + 1);
  });
  const dates = [...byDate.keys()].sort().slice(-30);
  const max = Math.max(1, ...dates.map((d) => byDate.get(d)));

  const bars = el("div", { class: "timeline-bars" });
  dates.forEach((d) => {
    const count = byDate.get(d);
    const bar = el("div", {
      class: "timeline-bar",
      style: `height:${Math.max(4, (count / max) * 100)}%`,
      title: `${d}: ${count} log row(s)`,
    });
    bars.appendChild(bar);
  });
  block.appendChild(bars);
  return block;
}

function renderTriggerBreakdown() {
  const block = el("div", { class: "section-block" });
  block.appendChild(el("h3", { class: "section-heading" }, "Trigger breakdown (all logged runs)"));

  const counts = new Map();
  state.runsLog.forEach((r) => {
    const t = (r.triggers || "").trim();
    if (!t || t === "none") return;
    counts.set(t, (counts.get(t) || 0) + 1);
  });
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const max = Math.max(1, ...entries.map((e) => e[1]));

  const wrap = el("div", { class: "card" });
  entries.forEach(([code, count]) => {
    const row = el("div", { style: "display:flex;align-items:center;gap:10px;margin-bottom:8px;font-size:13px;" });
    row.appendChild(el("div", { style: "width:140px;color:var(--text-dim);" }, code));
    const barOuter = el("div", { style: "flex:1;background:var(--bg-elevated);border-radius:4px;height:14px;overflow:hidden;" });
    barOuter.appendChild(el("div", { style: `width:${(count / max) * 100}%;height:100%;background:var(--accent-dim);` }));
    row.appendChild(barOuter);
    row.appendChild(el("div", { style: "width:36px;text-align:right;" }, String(count)));
    wrap.appendChild(row);
  });
  block.appendChild(wrap);
  return block;
}

function renderCompaniesList() {
  const root = el("div");
  root.appendChild(el("h1", { class: "page-title" }, "Companies"));
  root.appendChild(el("p", { class: "page-subtitle" }, `${state.companies.size} companies tracked.`));

  const controls = el("div", { class: "controls-row" });
  const searchInput = el("input", { class: "text-input", type: "text", placeholder: "Search ticker or name…" });
  const industrySelect = el("select", { class: "select-input" });
  industrySelect.appendChild(el("option", { value: "" }, "All industries"));
  state.industrySlugs.forEach((slug) => industrySelect.appendChild(el("option", { value: slug }, slug)));
  const triggerSelect = el("select", { class: "select-input" });
  triggerSelect.innerHTML = `
    <option value="">All triggers</option>
    <option value="EARN_PRE">EARN_PRE</option>
    <option value="EARN_POST">EARN_POST</option>
    <option value="VOL">VOL</option>
    <option value="other">Other / manual</option>
  `;
  controls.appendChild(searchInput);
  controls.appendChild(industrySelect);
  controls.appendChild(triggerSelect);
  root.appendChild(controls);

  const table = el("table", { class: "data-table" });
  table.innerHTML = `
    <thead><tr>
      <th class="sortable" data-key="ticker">Ticker</th>
      <th class="sortable" data-key="name">Name</th>
      <th class="sortable" data-key="industry">Industry</th>
      <th>1D</th><th>1W</th><th>1M</th><th>3M</th><th>1Y</th><th>Fwd P/E</th><th></th>
      <th class="sortable" data-key="date">Last run</th>
      <th class="sortable" data-key="type">Type</th>
      <th>Triggers</th>
    </tr></thead>
    <tbody></tbody>
  `;
  root.appendChild(table);
  const tbody = table.querySelector("tbody");

  let sortKey = "ticker";
  let sortDir = 1;

  function rowsData() {
    const q = searchInput.value.trim().toLowerCase();
    const industryFilter = industrySelect.value;
    const triggerFilter = triggerSelect.value;
    const data = [];
    for (const [ticker, meta] of state.companies.entries()) {
      const run = companyLatestRun(meta) || {};
      const triggers = run.triggers || [];
      if (q && !(ticker.toLowerCase().includes(q) || (meta.name || "").toLowerCase().includes(q))) continue;
      if (industryFilter && meta.industry !== industryFilter) continue;
      if (triggerFilter === "other") {
        if (triggers.some((t) => LANDING_TRIGGERS.includes(t))) continue;
      } else if (triggerFilter && !triggers.includes(triggerFilter)) continue;
      data.push({ ticker, name: meta.name || "", industry: meta.industry || "", date: run.date || "", type: run.type || "", triggers });
    }
    data.sort((a, b) => {
      const av = a[sortKey] || "";
      const bv = b[sortKey] || "";
      return av < bv ? -1 * sortDir : av > bv ? 1 * sortDir : 0;
    });
    return data;
  }

  function redraw() {
    const data = rowsData();
    tbody.innerHTML = "";
    if (!data.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="13">No companies match these filters.</td></tr>`;
      return;
    }
    data.forEach((d) => {
      const row = el("tr");
      row.innerHTML = `
        <td>${companyLink(d.ticker)}</td>
        <td class="cell-dim">${escapeHtml(d.name)}</td>
        <td class="cell-dim">${escapeHtml(d.industry)}</td>
        ${priceCellsPlaceholder()}
        ${refreshButtonCell(d.ticker)}
        <td class="cell-dim">${escapeHtml(d.date)}</td>
        <td class="cell-dim">${escapeHtml(d.type)}</td>
        <td>${d.triggers.map(triggerChip).join("")}</td>
      `;
      tbody.appendChild(row);
      renderPriceCellsInto(row, d.ticker);
    });
  }

  table.querySelectorAll("th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.getAttribute("data-key");
      if (sortKey === key) sortDir *= -1;
      else { sortKey = key; sortDir = 1; }
      redraw();
    });
  });
  searchInput.addEventListener("input", redraw);
  industrySelect.addEventListener("change", redraw);
  triggerSelect.addEventListener("change", redraw);

  redraw();
  setView(root);
}

async function renderCompanyDetail(ticker) {
  viewLoading(`Loading ${ticker}…`);
  const meta = state.companies.get(ticker);
  if (!meta) {
    viewError(`No company found for ticker "${ticker}".`);
    return;
  }

  let currentMd;
  try {
    currentMd = await fetchRawText(`companies/${ticker}/current.md`);
  } catch (err) {
    viewError(`Failed to load companies/${ticker}/current.md: ${err}`);
    return;
  }

  const root = el("div");
  root.appendChild(el("a", { class: "back-link", href: "#/companies" }, "← All companies"));

  const header = el("div", { class: "detail-header" });
  const left = el("div");
  left.appendChild(el("h1", {}, `${meta.name || ticker} (${ticker})`));
  left.appendChild(
    el("div", { class: "meta-line", html: `Industry: <a href="#/industry/${encodeURIComponent(meta.industry)}">${escapeHtml(meta.industry)}</a> · First analyzed ${escapeHtml(meta.first_analyzed || "—")}` })
  );
  header.appendChild(left);

  const versionPicker = el("div", { class: "version-picker" });
  versionPicker.appendChild(el("span", {}, "Version:"));
  const select = el("select", { class: "select-input" });
  const runsSorted = [...(meta.runs || [])].sort((a, b) => (a.date < b.date ? 1 : -1));
  select.appendChild(el("option", { value: "current" }, "Current"));
  runsSorted.forEach((r) => select.appendChild(el("option", { value: r.date }, `${r.date} (${r.type})`)));
  versionPicker.appendChild(select);
  header.appendChild(versionPicker);

  root.appendChild(header);

  const bodyContainer = el("div");
  root.appendChild(bodyContainer);
  setView(root);

  function renderMarkdownInto(md) {
    const doc = parseDocument(md);
    bodyContainer.innerHTML = "";
    if (doc.headerMarkdown) {
      const headerCard = el("div", { class: "card", html: marked.parse(doc.headerMarkdown) });
      bodyContainer.appendChild(headerCard);
    }
    bodyContainer.appendChild(renderDocumentSections(doc.sections));
  }

  renderMarkdownInto(currentMd);

  select.addEventListener("change", async () => {
    const v = select.value;
    bodyContainer.innerHTML = `<div class="loading">Loading version…</div>`;
    try {
      const md = v === "current"
        ? await fetchRawText(`companies/${ticker}/current.md`)
        : await fetchRawText(`companies/${ticker}/versions/${v}.md`);
      renderMarkdownInto(md);
    } catch (err) {
      bodyContainer.innerHTML = `<div class="error-box">Failed to load version ${escapeHtml(v)}: ${escapeHtml(String(err))}</div>`;
    }
  });
}

async function renderIndustriesList() {
  viewLoading("Loading industries…");
  const root = el("div");
  root.appendChild(el("h1", { class: "page-title" }, "Industries"));
  root.appendChild(el("p", { class: "page-subtitle" }, `${state.industrySlugs.length} Five Forces write-ups.`));

  const grid = el("div", { class: "industry-grid" });
  root.appendChild(grid);
  setView(root);

  const companiesByIndustry = new Map();
  for (const [ticker, meta] of state.companies.entries()) {
    if (!meta.industry) continue;
    if (!companiesByIndustry.has(meta.industry)) companiesByIndustry.set(meta.industry, []);
    companiesByIndustry.get(meta.industry).push(ticker);
  }

  await Promise.all(
    state.industrySlugs.map(async (slug) => {
      const card = el("div", { class: "industry-card" });
      card.innerHTML = `<div class="loading">${escapeHtml(slug)}…</div>`;
      grid.appendChild(card);
      try {
        const md = await fetchRawText(`industries/${slug}/five-forces.md`);
        const doc = parseDocument(md);
        const verdictMatch = md.match(/\*\*Verdict:\*\*\s*(.+)/);
        card.innerHTML = "";
        card.appendChild(el("h3", {}, el("a", { href: `#/industry/${encodeURIComponent(slug)}` }, doc.title || slug)));
        card.appendChild(el("div", { class: "verdict" }, verdictMatch ? verdictMatch[1] : ""));
        const companies = (companiesByIndustry.get(slug) || []).sort();
        const list = el("div", { class: "companies-list" });
        if (companies.length) {
          companies.forEach((t, idx) => {
            list.appendChild(el("span", { html: companyLink(t) }));
            if (idx < companies.length - 1) list.appendChild(document.createTextNode(" · "));
          });
        } else {
          list.appendChild(el("span", { class: "cell-dim" }, "No tracked companies yet"));
        }
        card.appendChild(list);
      } catch (err) {
        card.innerHTML = `<div class="error-box">${escapeHtml(slug)}: failed to load</div>`;
      }
    })
  );
}

async function renderIndustryDetail(slug) {
  viewLoading(`Loading ${slug}…`);
  let md;
  try {
    md = await fetchRawText(`industries/${slug}/five-forces.md`);
  } catch (err) {
    viewError(`Failed to load industries/${slug}/five-forces.md: ${err}`);
    return;
  }
  const doc = parseDocument(md);
  const root = el("div");
  root.appendChild(el("a", { class: "back-link", href: "#/industries" }, "← All industries"));
  root.appendChild(el("h1", { class: "page-title" }, doc.title || slug));
  // five-forces.md has no "## " headings, so its whole body (table + verdict) lands in
  // headerMarkdown; render and colorize it here rather than in the sections fallback below.
  if (doc.headerMarkdown) {
    const headerCard = el("div", { class: "card", html: marked.parse(doc.headerMarkdown) });
    colorizeFiveForces(headerCard);
    root.appendChild(headerCard);
  }

  const companies = [...state.companies.entries()].filter(([, meta]) => meta.industry === slug);
  if (companies.length) {
    const usedBy = el("div", { class: "card" });
    usedBy.appendChild(el("h2", {}, "Tracked companies in this industry"));
    const body = el("div", { class: "md-body" });
    companies.forEach(([ticker], idx) => {
      body.innerHTML += companyLink(ticker) + (idx < companies.length - 1 ? " · " : "");
    });
    usedBy.appendChild(body);
    root.appendChild(usedBy);
  }

  // Robustness only: if a five-forces.md ever does use "## " headings, render them too.
  if (doc.sections.length) {
    root.appendChild(renderDocumentSections(doc.sections));
  }
  setView(root);
}

function renderLog() {
  const root = el("div");
  root.appendChild(el("h1", { class: "page-title" }, "Activity Log"));
  root.appendChild(el("p", { class: "page-subtitle" }, `${state.runsLog.length} rows from log/runs.csv.`));

  const controls = el("div", { class: "controls-row" });
  const searchInput = el("input", { class: "text-input", type: "text", placeholder: "Search ticker or notes…" });
  controls.appendChild(searchInput);
  root.appendChild(controls);

  const table = el("table", { class: "data-table" });
  table.innerHTML = `
    <thead><tr><th>Date</th><th>Ticker</th><th>Run type</th><th>Triggers</th><th>Result</th><th>Notes</th></tr></thead>
    <tbody></tbody>
  `;
  root.appendChild(table);
  const tbody = table.querySelector("tbody");

  function redraw() {
    const q = searchInput.value.trim().toLowerCase();
    const rows = [...state.runsLog]
      .filter((r) => !q || (r.ticker || "").toLowerCase().includes(q) || (r.notes || "").toLowerCase().includes(q))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    tbody.innerHTML = "";
    if (!rows.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="6">No rows match.</td></tr>`;
      return;
    }
    rows.forEach((r) => {
      const tickerCell = state.companies.has(r.ticker) ? companyLink(r.ticker) : escapeHtml(r.ticker || "");
      const row = el("tr");
      row.innerHTML = `
        <td class="cell-dim">${escapeHtml(r.date || "")}</td>
        <td>${tickerCell}</td>
        <td class="cell-dim">${escapeHtml(r.run_type || "")}</td>
        <td>${(r.triggers || "").split(/[,;]\s*/).filter(Boolean).map(triggerChip).join("")}</td>
        <td class="cell-dim">${escapeHtml(r.result || "")}</td>
        <td class="cell-dim" style="max-width:420px;">${escapeHtml(r.notes || "")}</td>
      `;
      tbody.appendChild(row);
    });
  }
  searchInput.addEventListener("input", redraw);
  redraw();
  setView(root);
}

/* ---------------- similarity map ---------------- */

// Generic English stopwords. No finance-specific list needed: TF-IDF's IDF term
// already downweights words that show up in nearly every write-up (e.g. "revenue").
const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "if", "then", "else", "for", "to", "of", "in", "on", "at", "by",
  "with", "from", "as", "is", "are", "was", "were", "be", "been", "being", "this", "that", "these", "those",
  "it", "its", "their", "them", "they", "he", "she", "his", "her", "we", "our", "you", "your", "i", "not",
  "no", "so", "than", "too", "very", "can", "will", "would", "could", "should", "may", "might", "must",
  "shall", "do", "does", "did", "has", "have", "had", "about", "into", "over", "under", "after", "before",
  "between", "per", "via", "also", "more", "most", "such", "own", "same", "other", "some", "any", "each",
  "which", "who", "whom", "what", "when", "where", "why", "how", "there", "here", "out", "up", "down", "off",
  "again", "further", "once", "only", "just", "both", "few", "while", "during", "above", "below", "because",
  "all", "one", "two", "three", "first", "second", "third", "year", "years", "company", "companys",
]);

function tokenize(text) {
  const matches = text.toLowerCase().match(/[a-z]{3,}/g) || [];
  return matches.filter((w) => !STOPWORDS.has(w));
}

function cleanForSimilarity(text) {
  return (text || "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[|*_`#>]/g, " ");
}

function findSection(sections, pattern) {
  const s = sections.find((sec) => pattern.test(sec.heading));
  return s ? s.body : "";
}

function buildSimilarityText(doc, fallback) {
  const snapshot = findSection(doc.sections, /^snapshot$/i);
  const fiveForces = findSection(doc.sections, /five forces/i);
  const verdictMatch = fiveForces.match(/\*\*Verdict:\*\*\s*(.+)/);
  const narrative = findSection(doc.sections, /prevailing narrative/i);
  const text = [snapshot, verdictMatch ? verdictMatch[1] : "", narrative].join(" ").trim();
  return cleanForSimilarity(text || fallback);
}

function buildTfidfVectors(tokenLists) {
  const df = new Map();
  tokenLists.forEach((tokens) => {
    new Set(tokens).forEach((t) => df.set(t, (df.get(t) || 0) + 1));
  });
  const N = tokenLists.length;
  return tokenLists.map((tokens) => {
    const tf = new Map();
    tokens.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    const vec = new Map();
    tf.forEach((count, term) => {
      const idf = Math.log((N + 1) / (df.get(term) + 1)) + 1;
      vec.set(term, (count / tokens.length) * idf);
    });
    return vec;
  });
}

function cosineSim(vecA, vecB) {
  let dot = 0, normA = 0, normB = 0;
  vecA.forEach((v, k) => {
    normA += v * v;
    if (vecB.has(k)) dot += v * vecB.get(k);
  });
  vecB.forEach((v) => (normB += v * v));
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function loadMapData() {
  const tickers = [...state.companies.keys()].sort();
  const texts = await Promise.all(
    tickers.map(async (ticker) => {
      const meta = state.companies.get(ticker);
      const fallback = `${meta.name || ""} ${(meta.industry || "").replace(/-/g, " ")}`;
      try {
        const md = await fetchRawText(`companies/${ticker}/current.md`);
        return buildSimilarityText(parseDocument(md), fallback);
      } catch (err) {
        return cleanForSimilarity(fallback);
      }
    })
  );
  const vectors = buildTfidfVectors(texts.map(tokenize));

  const nodes = tickers.map((ticker) => {
    const meta = state.companies.get(ticker);
    return { id: ticker, name: meta.name || ticker, industry: meta.industry || "" };
  });

  const n = tickers.length;
  const simMatrix = Array.from({ length: n }, () => new Array(n).fill(1));
  const neighborsByTicker = new Map(tickers.map((t) => [t, []]));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = cosineSim(vectors[i], vectors[j]);
      simMatrix[i][j] = sim;
      simMatrix[j][i] = sim;
      neighborsByTicker.get(tickers[i]).push({ ticker: tickers[j], sim });
      neighborsByTicker.get(tickers[j]).push({ ticker: tickers[i], sim });
    }
  }
  neighborsByTicker.forEach((list) => list.sort((a, b) => b.sim - a.sim));

  const { x, y } = computeSimilarityLayout(simMatrix);
  nodes.forEach((node, i) => {
    node.mdsX = x[i];
    node.mdsY = y[i];
  });

  state.mapData = { nodes, neighborsByTicker };
  return state.mapData;
}

// Symmetric eigendecomposition via the classic cyclic Jacobi rotation method.
// Simple and numerically stable for the small (tens of companies) matrices here.
function jacobiEigenDecomposition(matrix, n, maxSweeps = 100, tol = 1e-9) {
  const a = matrix.map((row) => row.slice());
  const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    if (off < tol) break;

    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-12) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        const app = a[p][p], aqq = a[q][q], apq = a[p][q];
        a[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
        a[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
        a[p][q] = 0;
        a[q][p] = 0;
        for (let k = 0; k < n; k++) {
          if (k !== p && k !== q) {
            const akp = a[k][p], akq = a[k][q];
            a[k][p] = c * akp - s * akq;
            a[p][k] = a[k][p];
            a[k][q] = s * akp + c * akq;
            a[q][k] = a[k][q];
          }
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p], vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }

  const eigenvalues = a.map((row, i) => row[i]);
  return { eigenvalues, eigenvectors: v }; // eigenvectors[:,k] corresponds to eigenvalues[k]
}

// Classical (Torgerson) MDS: finds 2D coordinates whose Euclidean distances best
// approximate the input dissimilarities, over every pair — not just linked neighbors.
// Used only as a well-centered starting point for the SMACOF refinement below: the
// eigen-based criterion it optimizes isn't quite the same as "match these distances,"
// and tends to understate similarity structure in sparse, high-dimensional text data.
function classicalMds(simMatrix) {
  const n = simMatrix.length;
  const dist2 = simMatrix.map((row) => row.map((s) => Math.pow(1 - s, 2)));

  const rowMean = dist2.map((row) => row.reduce((a, b) => a + b, 0) / n);
  const grandMean = rowMean.reduce((a, b) => a + b, 0) / n;

  const b = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => -0.5 * (dist2[i][j] - rowMean[i] - rowMean[j] + grandMean))
  );

  const { eigenvalues, eigenvectors } = jacobiEigenDecomposition(b, n);
  const order = eigenvalues
    .map((val, idx) => ({ val, idx }))
    .sort((a, c) => c.val - a.val);
  const [i1, i2] = [order[0].idx, order[1] ? order[1].idx : order[0].idx];
  const scale1 = Math.sqrt(Math.max(eigenvalues[i1], 0));
  const scale2 = Math.sqrt(Math.max(eigenvalues[i2], 0));

  return {
    x: eigenvectors.map((row) => row[i1] * scale1),
    y: eigenvectors.map((row) => row[i2] * scale2),
  };
}

// SMACOF (stress majorization): iteratively moves points to directly minimize the
// mismatch between plotted distance and target dissimilarity for every pair, which
// is the actual property we want ("closer = more similar") rather than a proxy for it.
function smacofRefine(dissim, x0, y0, iterations = 300) {
  const n = dissim.length;
  let x = x0.slice();
  let y = y0.slice();
  for (let it = 0; it < iterations; it++) {
    const d = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        d[i][j] = Math.max(Math.hypot(x[i] - x[j], y[i] - y[j]), 1e-9);
      }
    }
    const nx = new Array(n).fill(0);
    const ny = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      let sx = 0, sy = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const w = dissim[i][j] / d[i][j];
        sx += w * (x[i] - x[j]);
        sy += w * (y[i] - y[j]);
      }
      nx[i] = sx / n;
      ny[i] = sy / n;
    }
    x = nx;
    y = ny;
  }
  return { x, y };
}

function computeSimilarityLayout(simMatrix) {
  const seed = classicalMds(simMatrix);
  const dissim = simMatrix.map((row) => row.map((s) => 1 - s));
  return smacofRefine(dissim, seed.x, seed.y);
}

async function renderMap() {
  const root = el("div");
  root.appendChild(el("h1", { class: "page-title" }, "Similarity Map"));
  root.appendChild(
    el(
      "p",
      { class: "page-subtitle" },
      "Position is computed with multidimensional scaling (MDS) over text similarity of each company's Snapshot, Five Forces verdict and Prevailing narrative, so on-screen distance between any two dots approximates how different their businesses are — not just an approximate pull toward near neighbors. Dot color is a loose industry tag (several industries can share a color; hover a dot for its exact one)."
    )
  );
  const wrap = el("div", { class: "map-wrap" });
  root.appendChild(wrap);
  root.appendChild(
    el("div", { class: "map-caption" }, "Scroll or pinch to zoom, click a dot to open the company page.")
  );
  setView(root);

  let data = state.mapData;
  if (!data) {
    wrap.innerHTML = `<div class="loading" style="padding:24px;">Computing similarity across ${state.companies.size} companies…</div>`;
    data = await loadMapData();
    if (!document.body.contains(wrap)) return; // user navigated away while this awaited
    wrap.innerHTML = "";
  }

  const width = wrap.clientWidth || 900;
  const height = wrap.clientHeight || 640;
  const pad = 40;
  const color = d3.scaleOrdinal(d3.schemeTableau10);
  const nodes = data.nodes.map((n) => ({ ...n }));

  // Fit the MDS coordinates into the canvas uniformly (same factor on both axes,
  // so relative distances — the whole point of MDS — aren't distorted).
  const xs = nodes.map((n) => n.mdsX);
  const ys = nodes.map((n) => n.mdsY);
  const rangeX = Math.max(...xs) - Math.min(...xs) || 1;
  const rangeY = Math.max(...ys) - Math.min(...ys) || 1;
  const scale = Math.min((width - 2 * pad) / rangeX, (height - 2 * pad) / rangeY);
  const midX = (Math.max(...xs) + Math.min(...xs)) / 2;
  const midY = (Math.max(...ys) + Math.min(...ys)) / 2;
  nodes.forEach((node) => {
    node.x = width / 2 + (node.mdsX - midX) * scale;
    node.y = height / 2 + (node.mdsY - midY) * scale;
  });

  // Settle only enough to resolve overlapping dots/labels, pinned toward the true
  // MDS position so the faithful layout isn't meaningfully disturbed.
  const settle = d3
    .forceSimulation(nodes)
    .force("x", d3.forceX((d) => d.x).strength(0.9))
    .force("y", d3.forceY((d) => d.y).strength(0.9))
    .force("collide", d3.forceCollide(14))
    .stop();
  for (let i = 0; i < 150; i++) settle.tick();
  nodes.forEach((d) => {
    d.x = Math.max(pad / 2, Math.min(width - pad / 2, d.x));
    d.y = Math.max(pad / 2, Math.min(height - pad / 2, d.y));
  });

  const svg = d3.select(wrap).append("svg").attr("viewBox", `0 0 ${width} ${height}`);
  const g = svg.append("g");
  svg.call(d3.zoom().scaleExtent([0.3, 5]).on("zoom", (event) => g.attr("transform", event.transform)));

  const tooltip = el("div", { class: "map-tooltip" });
  wrap.appendChild(tooltip);

  const nodeSel = g
    .selectAll("g.map-node")
    .data(nodes)
    .join("g")
    .attr("class", "map-node")
    .attr("transform", (d) => `translate(${d.x},${d.y})`)
    .on("click", (event, d) => {
      location.hash = `#/company/${encodeURIComponent(d.id)}`;
    })
    .on("mouseenter", (event, d) => {
      const neighbors = (data.neighborsByTicker.get(d.id) || []).slice(0, 3);
      tooltip.innerHTML = `
        <div class="tt-title">${escapeHtml(d.name)} (${escapeHtml(d.id)})</div>
        <div class="tt-dim">${escapeHtml(d.industry)}</div>
        ${
          neighbors.length
            ? `<div style="margin-top:6px;">Closest: ${neighbors
                .map((n) => `${escapeHtml(n.ticker)} (${Math.round(n.sim * 100)}%)`)
                .join(", ")}</div>`
            : ""
        }
      `;
      tooltip.style.display = "block";
    })
    .on("mousemove", (event) => {
      const rect = wrap.getBoundingClientRect();
      tooltip.style.left = `${event.clientX - rect.left + 14}px`;
      tooltip.style.top = `${event.clientY - rect.top + 14}px`;
    })
    .on("mouseleave", () => {
      tooltip.style.display = "none";
    });

  nodeSel.append("circle").attr("r", 8).attr("fill", (d) => color(d.industry));
  nodeSel.append("text").attr("dy", -12).attr("text-anchor", "middle").text((d) => d.id);
}

/* ---------------- router ---------------- */

function setActiveNav(route) {
  document.querySelectorAll(".nav-link").forEach((a) => {
    a.classList.toggle("active", a.getAttribute("data-route") === route);
  });
}

async function handleRoute() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const parts = hash.split("/").filter(Boolean);

  if (!state.loaded) {
    viewLoading("Loading company-research repo from GitHub…");
    return;
  }

  if (parts.length === 0) {
    setActiveNav("/");
    renderDashboard();
  } else if (parts[0] === "companies") {
    setActiveNav("/companies");
    renderCompaniesList();
  } else if (parts[0] === "company" && parts[1]) {
    setActiveNav("/companies");
    await renderCompanyDetail(decodeURIComponent(parts[1]));
  } else if (parts[0] === "industries") {
    setActiveNav("/industries");
    await renderIndustriesList();
  } else if (parts[0] === "industry" && parts[1]) {
    setActiveNav("/industries");
    await renderIndustryDetail(decodeURIComponent(parts[1]));
  } else if (parts[0] === "map") {
    setActiveNav("/map");
    await renderMap();
  } else if (parts[0] === "log") {
    setActiveNav("/log");
    renderLog();
  } else {
    setActiveNav("/");
    viewError("Page not found.");
  }
}

async function boot() {
  window.addEventListener("hashchange", handleRoute);
  await handleRoute(); // shows loading state
  try {
    await loadAll();
    document.getElementById("repo-status").textContent = `Synced: ${state.companies.size} companies, ${state.industrySlugs.length} industries`;
  } catch (err) {
    document.getElementById("repo-status").textContent = "Failed to sync with GitHub";
    viewError(`Failed to load data from GitHub: ${err}`);
    return;
  }
  await handleRoute();
}

boot();
