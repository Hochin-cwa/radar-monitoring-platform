/**
 * history.js — 儀器歷史資料頁面控制器
 * 繪製 DiffTime 時序折線圖（含三條閾值水平線）
 * 繪製 CPU / 記憶體 / 磁碟三張時序圖，支援多種時間範圍切換。
 */

(function () {
  'use strict';

  // ── URL 參數 ──────────────────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  const FILE_TYPE = params.get('file_type') || '';
  const IP = params.get('ip') || '';
  const EQUIPMENT_NAME = params.get('name') || FILE_TYPE;

  // ── 頁面標題 ──────────────────────────────────────────────
  document.title = `${EQUIPMENT_NAME}（${IP}）— 歷史資料`;

  // ── 狀態 ──────────────────────────────────────────────────
  let _currentRange = '6h';

  // ── Chart 實例 ────────────────────────────────────────────
  let _diffChart = null;

  // ── 共用 Chart.js 時間軸選項 ──────────────────────────────
  function timeScaleOptions() {
    return {
      type: 'time',
      time: { tooltipFormat: 'yyyy-MM-dd HH:mm', displayFormats: { hour: 'MM/dd HH:mm', day: 'MM/dd', week: 'MM/dd', month: 'yyyy/MM' } },
      ticks: { color: '#94a3b8', maxTicksLimit: 8 },
      grid: { color: '#1e2235' },
    };
  }

  function yScaleOptions(label) {
    return {
      title: { display: true, text: label, color: '#94a3b8', font: { size: 11 } },
      ticks: { color: '#94a3b8' },
      grid: { color: '#1e2235' },
    };
  }

  function baseChartOptions(yLabel) {
    return {
      normalized: true,
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1a1d27',
          borderColor: '#2d3148',
          borderWidth: 1,
          titleColor: '#94a3b8',
          bodyColor: '#e2e8f0',
        },
      },
      scales: {
        x: timeScaleOptions(),
        y: yScaleOptions(yLabel),
      },
    };
  }

  // ── 建立或更新 DiffTime 圖 ────────────────────────────────
  function renderDiffChart(data, thresholdYellow, thresholdOrange, thresholdRed) {
    const noDataEl = document.getElementById('diff-no-data');
    const canvas = document.getElementById('diff-chart');

    if (!data || data.length === 0) {
      noDataEl.classList.remove('hidden');
      canvas.style.display = 'none';
      if (_diffChart) { _diffChart.destroy(); _diffChart = null; }
      return;
    }

    noDataEl.classList.add('hidden');
    canvas.style.display = '';

    // 同一個 FileTime（x 軸時間）有多筆 DiffTime（同一次掃描的多個檔案），
    // 取平均值後只畫一個點，避免垂直散布。
    const rawPoints = data
      .map(d => ({ x: new Date(d.time).getTime(), y: d.diff_time_minutes }))
      .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));

    // 依 x（epoch ms）分組取平均
    const grouped = {};
    for (const p of rawPoints) {
      if (!grouped[p.x]) grouped[p.x] = { sum: 0, count: 0 };
      grouped[p.x].sum += p.y;
      grouped[p.x].count += 1;
    }
    const points = Object.keys(grouped)
      .map(x => ({ x: Number(x), y: grouped[x].sum / grouped[x].count }))
      .sort((a, b) => a.x - b.x);

    if (points.length === 0) {
      noDataEl.classList.remove('hidden');
      canvas.style.display = 'none';
      if (_diffChart) { _diffChart.destroy(); _diffChart = null; }
      return;
    }

    const tYellow = thresholdYellow != null ? thresholdYellow : null;
    const tOrange = thresholdOrange != null ? thresholdOrange : null;
    const tRed = thresholdRed != null ? thresholdRed : null;

    // y 軸改為固定範圍：從 0 起算，上界必須同時容納資料最大值與三個閾值，
    // 並額外保留 10% 邊界，讓最高的閾值線（通常是紅色）不會貼齊上緣。
    // 資料量可能上萬筆，用迴圈而非 Math.max(...arr) 避免超出參數上限。
    let dataMax = points[0].y;
    for (const p of points) {
      if (p.y > dataMax) dataMax = p.y;
    }
    const thresholdMax = Math.max(
      tYellow != null ? tYellow : 0,
      tOrange != null ? tOrange : 0,
      tRed != null ? tRed : 0,
    );
    // 固定 y 軸下界為 0，上界取「資料最大值」與「最大閾值」中較大者再加 10% 邊界，
    // 並設一個最小高度（至少 1 分）避免資料與閾值都極小時圖形被壓扁。
    const axisMin = 0;
    const axisMax = Math.max(dataMax, thresholdMax, 1) * 1.1;

    // 閾值水平線：以 borderDash 虛線 dataset 實作。
    // 固定範圍已保證三個閾值都落在 y 軸內，因此一律畫出，圖例與線條一致。
    function thresholdDataset(value, color, label) {
      if (value == null) return null;
      const first = points[0].x;
      const last = points[points.length - 1].x;
      return {
        label,
        data: [{ x: first, y: value }, { x: last, y: value }],
        borderColor: color,
        borderWidth: 1.5,
        borderDash: [6, 4],
        pointRadius: 0,
        fill: false,
        tension: 0,
        order: 1,
      };
    }

    const datasets = [
      {
        label: 'DiffTime（分鐘）',
        data: points,
        borderColor: '#38bdf8',
        backgroundColor: '#38bdf8',
        borderWidth: 1,
        // 每筆數值都畫出點；同一時間多筆時才看得出分布
        pointRadius: 2,
        pointHoverRadius: 4,
        pointBackgroundColor: '#38bdf8',
        fill: false,
        // 同一個 x 有多筆，平滑曲線會產生假造的擺盪，關閉
        tension: 0,
        order: 0,
      },
    ];

    const yellowDs = thresholdDataset(tYellow, '#facc15', `黃色閾值 ${tYellow} 分`);
    const orangeDs = thresholdDataset(tOrange, '#fb923c', `橙色閾值 ${tOrange} 分`);
    const redDs = thresholdDataset(tRed, '#ef4444', `紅色閾值 ${tRed} 分`);
    if (yellowDs) datasets.push(yellowDs);
    if (orangeDs) datasets.push(orangeDs);
    if (redDs) datasets.push(redDs);

    const options = baseChartOptions('分鐘');
    options.plugins.legend = {
      display: true,
      labels: { color: '#94a3b8', font: { size: 11 }, boxWidth: 20 },
    };
    options.plugins.tooltip.callbacks = {
      label: ctx => `${ctx.dataset.label}：${Number(ctx.parsed.y).toFixed(3)} 分`,
    };
    options.scales.x.time.tooltipFormat = 'yyyy-MM-dd HH:mm:ss';
    // 固定 y 軸範圍
    options.scales.y.min = axisMin;
    options.scales.y.max = axisMax;

    if (_diffChart) {
      _diffChart.data.datasets = datasets;
      _diffChart.options = options;
      _diffChart.update('none');
    } else {
      _diffChart = new Chart(canvas, { type: 'line', data: { datasets }, options });
    }
  }

  // ── 系統圖統一樣式 ────────────────────────────────────────
  // 所有系統圖（CPU/記憶體/磁碟）折線統一使用橘色。
  const SYS_ORANGE = 'rgb(251,146,60)';
  const SYS_ORANGE_FILL = 'rgba(251,146,60,0.08)';

  // 系統圖 y 軸預設固定 0%–100%，可傳入 yMax 覆寫上限（例如 CPU 負載用 0%–10%）。
  function systemChartOptions(yLabel, yMax = 100) {
    const options = baseChartOptions(yLabel);
    options.scales.y.min = 0;
    options.scales.y.max = yMax;
    return options;
  }

  // ── 建立或更新系統圖（通用） ──────────────────────────────
  // chartInstances stores { canvasId: Chart instance }
  const _chartInstances = {};
  // 圖表資料欄位對照(集中管理,避免在卡片定義中散落字串常值)
  const METRIC_FIELDS = Object.freeze({
    cpuLoad5:  'load_5',
    cpuLoad15: 'load_15',
    memory:    'memory_use',
    diskUsed:  'used',
  });

  function renderSingleChart(canvasId, noDataId, data, field, yLabel, color, yMax = 100) {
    const noDataEl = document.getElementById(noDataId);
    const canvas = document.getElementById(canvasId);
    if (!canvas || !noDataEl) return;

    // Ensure data is an array
    const arr = Array.isArray(data) ? data : [];
    const points = arr
      .map(d => ({ x: new Date(d.time).getTime(), y: d[field] }))
      .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
      .sort((a, b) => a.x - b.x);

    if (points.length === 0) {
      noDataEl.classList.remove('hidden');
      canvas.style.display = 'none';
      if (_chartInstances[canvasId]) { _chartInstances[canvasId].destroy(); delete _chartInstances[canvasId]; }
      return;
    }

    noDataEl.classList.add('hidden');
    canvas.style.display = '';

    const dataset = {
      label: yLabel,
      data: points,
      borderColor: SYS_ORANGE,
      backgroundColor: SYS_ORANGE_FILL,
      borderWidth: 1.5,
      pointRadius: 0,
      fill: true,
      tension: 0.2,
    };

    if (_chartInstances[canvasId]) {
      _chartInstances[canvasId].data.datasets = [dataset];
      _chartInstances[canvasId].options = systemChartOptions(yLabel, yMax);
      _chartInstances[canvasId].update('none');
    } else {
      _chartInstances[canvasId] = new Chart(canvas, {
        type: 'line',
        data: { datasets: [dataset] },
        options: systemChartOptions(yLabel, yMax),
      });
    }
  }

  /**
   * Dynamically build system chart cards and render charts.
   * API: GET /api/v1/history/system?ip=...&range=...
   * Response format:
   *   cpu:    [{time, load_1, load_5, load_15}]
   *   memory: [{time, memory_use}]
   *   disk:   [{time, file_system, used}]
   *
   * CPU/Memory data comes from SystemStatus DB (Status table).
   * Disk data comes from DiskStatus DB (Status table).
   */
  function renderSystemCharts(sysData) {
    const cpuMemGrid = document.getElementById('cpu-memory-charts-grid');
    const diskGrid = document.getElementById('disk-charts-grid');

    // Destroy existing chart instances before rebuilding DOM
    Object.keys(_chartInstances).forEach(id => {
      _chartInstances[id].destroy();
      delete _chartInstances[id];
    });

    // ── CPU + Memory cards ──
    // cpu 是一個扁平陣列，每筆同時含 load_1 / load_5 / load_15
    const cpuData = Array.isArray(sysData.cpu) ? sysData.cpu : [];
    const memData = Array.isArray(sysData.memory) ? sysData.memory : [];

    // 卡片定義：single = 單線圖
    // CPU 負載 5m / 15m 分別為獨立圖表，Y 軸範圍 0%–10%
    
    const cpuMemCards = [
      { type: 'single', title: 'CPU 負載 5m（Load_5）',   canvasId: 'chart-cpu-load_5',  noDataId: 'nodata-cpu-load_5',  data: cpuData, field: METRIC_FIELDS.cpuLoad5,  yLabel: 'Load_5',  yMax: 10 },
      { type: 'single', title: 'CPU 負載 15m（Load_15）', canvasId: 'chart-cpu-load_15', noDataId: 'nodata-cpu-load_15', data: cpuData, field: METRIC_FIELDS.cpuLoad15, yLabel: 'Load_15', yMax: 10 },
      { type: 'single', title: '記憶體使用率（Memory %）', canvasId: 'chart-memory',      noDataId: 'nodata-memory',      data: memData, field: METRIC_FIELDS.memory,    yLabel: 'Memory %' },
    ];

    if (cpuMemGrid) {
      cpuMemGrid.innerHTML = cpuMemCards.map(c => `
        <div class="system-chart-card">
          <h3>${c.title}</h3>
          <div class="system-chart-wrapper">
            <canvas id="${c.canvasId}"></canvas>
            <div id="${c.noDataId}" class="no-data hidden">此時間範圍內無資料</div>
          </div>
        </div>
      `).join('');

      for (const c of cpuMemCards) {
        renderSingleChart(c.canvasId, c.noDataId, c.data, c.field, c.yLabel, c.color, c.yMax);
      }
    }

    // ── Disk cards ──
    // disk 是扁平陣列 [{time, file_system, used}]，在前端依掛載點分組
    const diskCards = [];
    const diskDataObj = {};
    for (const d of (Array.isArray(sysData.disk) ? sysData.disk : [])) {
      const fs = d.file_system || '(unknown)';
      (diskDataObj[fs] = diskDataObj[fs] || []).push({ time: d.time, used: d.used });
    }
    const diskPaths = Object.keys(diskDataObj).sort();

    for (const fsPath of diskPaths) {
      const safeId = fsPath.replace(/[^a-zA-Z0-9]/g, '_');
      const canvasId = `chart-disk-${safeId}`;
      const noDataId = `nodata-disk-${safeId}`;
      diskCards.push({
        title: `磁碟 ${fsPath}（Used %）`,
        canvasId,
        noDataId,
        data: diskDataObj[fsPath],
        field: METRIC_FIELDS.diskUsed,
        yLabel: 'Used %',
        color: 'rgb(251,146,60)',
      });
    }

    if (diskPaths.length === 0) {
      diskCards.push({
        title: '磁碟使用率',
        canvasId: 'chart-disk-empty',
        noDataId: 'nodata-disk-empty',
        data: [],
        field: METRIC_FIELDS.diskUsed,
        yLabel: 'Used %',
        color: 'rgb(251,146,60)',
      });
    }

    if (diskGrid) {
      diskGrid.innerHTML = diskCards.map(c => `
        <div class="system-chart-card">
          <h3>${c.title}</h3>
          <div class="system-chart-wrapper">
            <canvas id="${c.canvasId}"></canvas>
            <div id="${c.noDataId}" class="no-data hidden">此時間範圍內無資料</div>
          </div>
        </div>
      `).join('');

      for (const c of diskCards) {
        renderSingleChart(c.canvasId, c.noDataId, c.data, c.field, c.yLabel, c.color);
      }
    }
  }

  // ── 狀態列 ────────────────────────────────────────────────
  function showError(msg) {
    const bar = document.getElementById('status-bar');
    bar.textContent = msg;
    bar.className = 'status-bar error';
  }

  function hideError() {
    const bar = document.getElementById('status-bar');
    bar.className = 'status-bar hidden';
  }

  // ══════════════════════════════════════════════════════════
  // ═══ 雷達（rb5 / nexrad）與衛星專用顯示 ═══
  // ══════════════════════════════════════════════════════════
  // 分類規則需與後端 history_service 一致。
  const SATELLITE_TABLE_TYPES = ['HIMA_TP', 'HIMA_TN', 'GK2A_XW'];
  function instrumentKind(fileType) {
    const ft = (fileType || '').toLowerCase();
    if (SATELLITE_TABLE_TYPES.includes(fileType)) return 'satellite';
    if (ft.includes('rb5') || ft.includes('nexrad')) return 'radar';
    return 'generic';
  }

  const RANGE_MS = { '6h': 6 * 3600e3, '1d': 24 * 3600e3, '1w': 7 * 24 * 3600e3, '1m': 30 * 24 * 3600e3, '3m': 90 * 24 * 3600e3 };
  // 折線與圓點共用的顏色（色相分散，深色背景下可辨識）
  const RADAR_COLORS = [
    '#38bdf8', '#f472b6', '#a3e635', '#fb923c', '#c084fc', '#facc15',
    '#2dd4bf', '#f87171', '#818cf8', '#4ade80', '#e879f9', '#fbbf24',
    '#22d3ee', '#fb7185', '#94a3b8', '#86efac',
  ];
  const radarColor = i => RADAR_COLORS[i % RADAR_COLORS.length];

  let _radarLineChart = null;
  let _radarDotChart = null;

  function showSection(id, visible) {
    document.getElementById(id).classList.toggle('hidden', !visible);
  }

  function showOnly(kind) {
    showSection('generic-diff-section', kind === 'generic');
    showSection('radar-diff-section', kind === 'radar');
    showSection('satellite-section', kind === 'satellite');
  }

  function destroyRadarCharts() {
    if (_radarLineChart) { _radarLineChart.destroy(); _radarLineChart = null; }
    if (_radarDotChart) { _radarDotChart.destroy(); _radarDotChart = null; }
  }

  // 兩張圖共用的 x 軸：右端固定為現在，左端為現在減去選取範圍。
  function radarTimeScale(range) {
    const now = Date.now();
    const scale = timeScaleOptions();
    scale.min = now - (RANGE_MS[range] || RANGE_MS['6h']);
    scale.max = now;
    scale.time.tooltipFormat = 'yyyy-MM-dd HH:mm:ss';
    return scale;
  }

  // 固定 y 軸寬度，讓上下兩張圖的繪圖區左右對齊。
  function fixedYWidth(scale) { scale.afterFit = axis => { axis.width = 72; }; return scale; }

  function renderRadarLegend(variables) {
    const el = document.getElementById('radar-legend');
    el.textContent = '';
    variables.forEach((v, i) => {
      const item = document.createElement('span');
      item.className = 'radar-legend-item';
      const sw = document.createElement('span');
      sw.className = 'radar-legend-swatch';
      sw.style.background = radarColor(i);
      const label = document.createElement('span');
      label.textContent = `${i + 1}：${v}`;
      item.append(sw, label);
      el.appendChild(item);
    });
  }

  function renderRadarCharts(res, range) {
    destroyRadarCharts();
    const variables = Array.isArray(res.variables) ? res.variables : [];
    const rows = Array.isArray(res.data) ? res.data : [];
    const lineCanvas = document.getElementById('radar-line-chart');
    const dotCanvas = document.getElementById('radar-dot-chart');
    const lineNo = document.getElementById('radar-line-no-data');
    const dotNo = document.getElementById('radar-dot-no-data');

    renderRadarLegend(variables);

    const byVar = {};
    for (const r of rows) {
      const x = new Date(r.time).getTime();
      if (!Number.isFinite(x)) continue;
      (byVar[r.variable] = byVar[r.variable] || []).push({ x, diff: r.diff_time_minutes });
    }
    const hasData = variables.some(v => (byVar[v] || []).length > 0);
    lineNo.classList.toggle('hidden', hasData);
    dotNo.classList.toggle('hidden', hasData);
    lineCanvas.style.display = hasData ? '' : 'none';
    dotCanvas.style.display = hasData ? '' : 'none';
    if (!hasData) return;

    // ── 折線圖：一個變數一條線 ──
    const lineSets = variables.map((v, i) => ({
      label: v,
      data: (byVar[v] || []).map(p => ({ x: p.x, y: p.diff })).sort((a, b) => a.x - b.x),
      borderColor: radarColor(i),
      backgroundColor: radarColor(i),
      borderWidth: 1.2,
      pointRadius: 1.5,
      pointHoverRadius: 4,
      tension: 0,
      fill: false,
    }));
    const lineOpts = baseChartOptions('分鐘');
    lineOpts.scales.x = radarTimeScale(range);
    lineOpts.scales.y.min = 0;
    fixedYWidth(lineOpts.scales.y);
    lineOpts.plugins.tooltip.callbacks = {
      label: ctx => `${ctx.dataset.label}：${Number(ctx.parsed.y).toFixed(2)} 分`,
    };
    _radarLineChart = new Chart(lineCanvas, { type: 'line', data: { datasets: lineSets }, options: lineOpts });

    // ── 打點圖：第 i 個變數畫在 y = i ──
    const dotSets = variables.map((v, i) => ({
      label: v,
      data: (byVar[v] || []).map(p => ({ x: p.x, y: i + 1 })),
      showLine: false,
      pointStyle: 'circle',
      pointRadius: 4,
      pointHoverRadius: 6,
      borderColor: radarColor(i),
      backgroundColor: 'transparent',
      borderWidth: 1.5,
    }));
    const dotOpts = baseChartOptions('變數');
    dotOpts.scales.x = radarTimeScale(range);
    dotOpts.scales.y.min = 0.5;
    dotOpts.scales.y.max = variables.length + 0.5;
    dotOpts.scales.y.ticks = {
      color: '#94a3b8',
      stepSize: 1,
      callback: val => (Number.isInteger(val) && variables[val - 1]) ? variables[val - 1] : '',
    };
    fixedYWidth(dotOpts.scales.y);
    dotOpts.plugins.tooltip.callbacks = {
      label: ctx => `${ctx.dataset.label}`,
    };
    _radarDotChart = new Chart(dotCanvas, { type: 'line', data: { datasets: dotSets }, options: dotOpts });
  }

  function renderSatelliteTable(res) {
    const table = document.getElementById('satellite-table');
    const empty = document.getElementById('satellite-no-data');
    document.getElementById('satellite-title').textContent =
      `衛星資料表 ${res.table || ''}（最近 ${Array.isArray(res.rows) ? res.rows.length : 0} 筆）`;
    table.textContent = '';
    const cols = Array.isArray(res.columns) ? res.columns : [];
    const rows = Array.isArray(res.rows) ? res.rows : [];
    empty.classList.toggle('hidden', rows.length > 0);
    if (rows.length === 0) return;

    const thead = table.createTHead().insertRow();
    for (const c of cols) {
      const th = document.createElement('th');
      th.textContent = c;
      thead.appendChild(th);
    }
    const tbody = table.createTBody();
    for (const r of rows) {
      const tr = tbody.insertRow();
      for (const c of cols) {
        const td = tr.insertCell();
        const v = r[c];
        if (v === null || v === undefined) {
          td.textContent = '-';
          td.className = 'null-cell';
        } else {
          td.textContent = String(v);
        }
      }
    }
  }

  // ── 載入並渲染所有圖表 ────────────────────────────────────

  async function loadAll(range) {
    if (!FILE_TYPE || !IP) {
      showError('缺少必要參數（file_type 或 ip）');
      return;
    }

    hideError();

    try {
      const kind = instrumentKind(FILE_TYPE);
      showOnly(kind);
      let actualIp = IP;

      if (kind === 'satellite') {
        renderSatelliteTable(await fetchSatelliteRecent(FILE_TYPE));
      } else if (kind === 'radar') {
        renderRadarCharts(await fetchRadarHistory(FILE_TYPE, IP, range), range);
      } else {
        // First fetch instrument history — backend may resolve to actual IP
        const instrData = await fetchInstrumentHistory(FILE_TYPE, IP, range);

        renderDiffChart(
          instrData.data,
          instrData.threshold_yellow,
          instrData.threshold_orange,
          instrData.threshold_red,
        );

        // Use the actual IP returned by instrument history for system queries
        actualIp = instrData.ip || IP;
      }

      // Fetch system history with actual IP; also try URL IP if different
      let sysData = await fetchSystemHistory(actualIp, range);

      // If system data is empty and actualIp differs from URL IP, try URL IP
      const hasCpuData = Array.isArray(sysData.cpu) && sysData.cpu.length > 0;
      if (!hasCpuData && actualIp !== IP) {
        sysData = await fetchSystemHistory(IP, range);
      }

      renderSystemCharts(sysData);
    } catch (err) {
      const msg = err.type === 'timeout'
        ? '請求逾時，請稍後再試'
        : err.type === 'db_error'
          ? '資料庫連線失敗'
          : `載入失敗：${err.message}`;
      showError(msg);
    }
  }

  // ══════════════════════════════════════════════════════════
  // ═══ MODE DETECTION ═══
  // ══════════════════════════════════════════════════════════
  const MODE = params.get('mode') || 'instrument';

  // 麵包屑：首頁 › 儀器/電腦即時狀況 › 名稱（IP）
  const _section = document.getElementById('breadcrumb-section');
  if (MODE === 'computer') {
    _section.href = '/computers.html';
    _section.textContent = '電腦即時狀況';
  }
  document.getElementById('breadcrumb-current').textContent =
    `${EQUIPMENT_NAME}${IP ? `（${IP}）` : ''} 歷史資料`;

  if (MODE === 'computer') {
    // ── Computer mode: three-column layout ──────────────────
    document.getElementById('instrument-mode').style.display = 'none';
    document.getElementById('computer-mode').style.display = '';
    document.getElementById('global-range-nav').style.display = 'flex';


    document.title = `${EQUIPMENT_NAME}（${IP}）— 電腦歷史資料`;

    const _compChartInstances = {};

    function compRenderSingleChart(canvasId, noDataId, data, field, yLabel, color, yMax = 100) {
      const noDataEl = document.getElementById(noDataId);
      const canvas = document.getElementById(canvasId);
      if (!canvas || !noDataEl) return;

      const arr = Array.isArray(data) ? data : [];
      const points = arr
        .map(d => ({ x: new Date(d.time).getTime(), y: d[field] }))
        .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
        .sort((a, b) => a.x - b.x);

      if (points.length === 0) {
        noDataEl.classList.remove('hidden');
        canvas.style.display = 'none';
        if (_compChartInstances[canvasId]) { _compChartInstances[canvasId].destroy(); delete _compChartInstances[canvasId]; }
        return;
      }

      noDataEl.classList.add('hidden');
      canvas.style.display = '';

      const dataset = {
        label: yLabel,
        data: points,
        borderColor: SYS_ORANGE,
        backgroundColor: SYS_ORANGE,
        borderWidth: 1.5,
        pointRadius: 0,
        fill: false,
        tension: 0.2,
      };

      const options = systemChartOptions(yLabel, yMax);

      if (_compChartInstances[canvasId]) {
        _compChartInstances[canvasId].data.datasets = [dataset];
        _compChartInstances[canvasId].options = options;
        _compChartInstances[canvasId].update('none');
      } else {
        _compChartInstances[canvasId] = new Chart(canvas, {
          type: 'line',
          data: { datasets: [dataset] },
          options,
        });
      }
    }

    function compRenderSystemCharts(sysData) {
      const cpuMemGrid = document.getElementById('computer-cpu-memory-grid');
      const diskGrid = document.getElementById('computer-disk-grid');

      Object.keys(_compChartInstances).forEach(id => {
        _compChartInstances[id].destroy();
        delete _compChartInstances[id];
      });

      // CPU + Memory
      // CPU 負載 5m / 15m 分別為獨立圖表，Y 軸範圍 0%–10%
      const cpuData = Array.isArray(sysData.cpu) ? sysData.cpu : [];
      const memData = Array.isArray(sysData.memory) ? sysData.memory : [];

      const cpuMemCards = [
        { type: 'single', title: 'CPU 負載 5m（Load_5）',   canvasId: 'chart-cpu-load_5',  noDataId: 'nodata-cpu-load_5',  data: cpuData, field: METRIC_FIELDS.cpuLoad5,  yLabel: 'Load_5',  yMax: 10 },
        { type: 'single', title: 'CPU 負載 15m（Load_15）', canvasId: 'chart-cpu-load_15', noDataId: 'nodata-cpu-load_15', data: cpuData, field: METRIC_FIELDS.cpuLoad15, yLabel: 'Load_15', yMax: 10 },
        { type: 'single', title: '記憶體使用率（Memory %）', canvasId: 'chart-memory',      noDataId: 'nodata-memory',      data: memData, field: METRIC_FIELDS.memory,    yLabel: 'Memory %' },
      ];

      if (cpuMemGrid) {
        cpuMemGrid.innerHTML = cpuMemCards.map(c => `
          <div class="system-chart-card">
            <h3>${c.title}</h3>
            <div class="system-chart-wrapper">
              <canvas id="${c.canvasId}"></canvas>
              <div id="${c.noDataId}" class="no-data hidden">此時間範圍內無資料</div>
            </div>
          </div>
        `).join('');
        for (const c of cpuMemCards) {
          compRenderSingleChart(c.canvasId, c.noDataId, c.data, c.field, c.yLabel, c.color, c.yMax);
        }
      }

      // Disk
      const diskCards = [];
      const diskDataObj = {};
      for (const d of (Array.isArray(sysData.disk) ? sysData.disk : [])) {
        const fs = d.file_system || '(unknown)';
        (diskDataObj[fs] = diskDataObj[fs] || []).push({ time: d.time, used: d.used });
      }
      const diskPaths = Object.keys(diskDataObj).sort();
      for (const fsPath of diskPaths) {
        const safeId = fsPath.replace(/[^a-zA-Z0-9]/g, '_');
        diskCards.push({ title: `磁碟 ${fsPath}（Used %）`, canvasId: `comp-chart-disk-${safeId}`, noDataId: `comp-nodata-disk-${safeId}`, data: diskDataObj[fsPath], field: METRIC_FIELDS.diskUsed, yLabel: 'Used %', color: 'rgb(251,146,60)' });
      }
      if (diskPaths.length === 0) {
        diskCards.push({ title: '磁碟使用率', canvasId: 'comp-chart-disk-empty', noDataId: 'comp-nodata-disk-empty', data: [], field: METRIC_FIELDS.diskUsed, yLabel: 'Used %', color: 'rgb(251,146,60)' });
      }
      if (diskGrid) {
        diskGrid.innerHTML = diskCards.map(c => `
          <div class="system-chart-card">
            <h3>${c.title}</h3>
            <div class="system-chart-wrapper">
              <canvas id="${c.canvasId}"></canvas>
              <div id="${c.noDataId}" class="no-data hidden">此時間範圍內無資料</div>
            </div>
          </div>
        `).join('');
        for (const c of diskCards) compRenderSingleChart(c.canvasId, c.noDataId, c.data, c.field, c.yLabel, c.color);
      }
    }

    // ── 左欄：載入電腦列表（科別按鈕展開式） ──────────────
    async function loadComputerNav() {
      try {
        const data = await fetchComputerStatus();
        const items = data.items || [];
        const navList = document.getElementById('computer-nav-list');
        // 依科別分組
        const groups = {};
        for (const item of items) {
          const dept = item.department || 'other';
          (groups[dept] = groups[dept] || []).push(item);
        }
        // DEPT_LABELS / DEPT_ORDER 統一由 /js/labels.js 提供。
        const orderedKeys = [...DEPT_ORDER.filter(k => groups[k]), ...Object.keys(groups).filter(k => !DEPT_ORDER.includes(k))];

        let html = '';
        for (const key of orderedKeys) {
          const label = DEPT_LABELS[key] || key;
          const containsCurrent = groups[key].some(item => item.ip === IP);
          html += `<button class="dept-toggle-btn${containsCurrent ? ' expanded' : ''}" data-dept-key="${key}">${label}</button>`;
          html += `<div class="dept-computer-list${containsCurrent ? ' show' : ''}" data-dept-list="${key}">`;
          for (const item of groups[key]) {
            const isActive = item.ip === IP;
            html += `<a class="nav-item${isActive ? ' active' : ''}" href="/history.html?mode=computer&ip=${encodeURIComponent(item.ip)}&name=${encodeURIComponent(item.equipment_name || item.ip)}">
              <div style="font-weight:500;">${item.equipment_name || item.ip}</div>
              <div style="font-size:0.72rem;color:#64748b;">${item.ip}</div>
            </a>`;
          }
          html += '</div>';
        }
        navList.innerHTML = html;

        // Wire up toggle buttons
        navList.querySelectorAll('.dept-toggle-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const key = btn.dataset.deptKey;
            const list = navList.querySelector(`.dept-computer-list[data-dept-list="${key}"]`);
            const isExpanded = btn.classList.contains('expanded');
            if (isExpanded) {
              btn.classList.remove('expanded');
              list.classList.remove('show');
            } else {
              btn.classList.add('expanded');
              list.classList.add('show');
            }
          });
        });
      } catch (e) {
        document.getElementById('computer-nav-list').innerHTML = '<p style="color:#64748b;font-size:0.78rem;">無法載入</p>';
      }
    }

    // ── 依 file_type 將儀器歸類為四種類型（與後端 status 表歸類邏輯一致） ──
    // 類型：radar / satellite / HFradar / radarwindprofiler
    function _categorizeInstrument(fileType) {
      const ft = fileType || '';
      if (ft.indexOf('HF') !== -1) return 'HFradar';
      if (ft.indexOf('satellite') !== -1 || ft.indexOf('SAT') !== -1 ||
          ft.startsWith('HIMA_') || ft.startsWith('GK2A_')) return 'satellite';
      if (ft.indexOf('windprofiler') !== -1 || ft.indexOf('WP') !== -1 ||
          ft.startsWith('RCCL_') || ft.startsWith('RCDS_')) return 'radarwindprofiler';
      return 'radar';
    }

    // 計算單一儀器的燈號等級與狀態文字
    function _instrumentLevel(inst) {
      const diff = inst.diff_time_minutes;
      const ty = inst.threshold_yellow;
      const to = inst.threshold_orange;
      const tr = inst.threshold_red;
      if (diff == null || diff > ALERT_RULES.instrument.disconnect_minutes) return { level: 'disconnected', badgeText: '⚠ 斷線' };
      if (diff > tr) return { level: 'red', badgeText: '⚠ 異常' };
      if (diff > to) return { level: 'orange', badgeText: '⚠ 異常' };
      if (diff > ty) return { level: 'yellow', badgeText: '⚠ 異常' };
      return { level: 'ok', badgeText: '✓ 正常' };
    }

    // ── 右欄：載入同 IP 的儀器（下拉式選單，含狀態燈號） ────────
    async function loadRelatedInstruments() {
      try {
        await loadAlertRules();
        const data = await fetchCurrentStatus();
        const instruments = data.instruments || [];
        const related = instruments.filter(i => i.ip === IP);
        const list = document.getElementById('related-instruments-list');

        if (related.length === 0) {
          list.innerHTML = '<p style="color:#64748b;font-size:0.78rem;">此 IP 無相關儀器</p>';
          return;
        }

        // 依四種類型分組
        const TYPE_KEYS = ['radar', 'satellite', 'HFradar', 'radarwindprofiler'];
        const TYPE_LABELS = {
          radar: 'radar',
          satellite: 'satellite',
          HFradar: 'HFradar',
          radarwindprofiler: 'radarwindprofiler',
        };
        const groups = {};
        for (const inst of related) {
          const key = _categorizeInstrument(inst.file_type);
          (groups[key] = groups[key] || []).push(inst);
        }

        let html = '';
        // 只顯示有對應儀器的類型下拉，完全隱藏空的類型
        for (const key of TYPE_KEYS) {
          const groupItems = groups[key] || [];
          if (groupItems.length === 0) continue;
          const label = TYPE_LABELS[key];
          // 所有類型下拉一律預設展開，直接看到所有相關儀器
          html += `<button class="dept-toggle-btn expanded" data-type-key="${key}">${label}</button>`;
          html += `<div class="dept-computer-list show" data-type-list="${key}">`;
          for (const inst of groupItems) {
            const { level, badgeText } = _instrumentLevel(inst);
            const isActive = inst.file_type === FILE_TYPE;
            const url = '/history.html?file_type=' + encodeURIComponent(inst.file_type || '') +
                        '&ip=' + encodeURIComponent(inst.ip || '') +
                        '&name=' + encodeURIComponent(inst.equipment_name || '');
            // 卡片保留：file_type（區分組內各儀器）+ 儀器狀況燈號 + 狀態文字
            // （移除重複的 IP／名稱等資訊）
            const ftLabel = inst.file_type || '--';
            html += `<a class="nav-item ri-status-item${isActive ? ' active' : ''}" href="${url}">
              <span class="ri-light ri-light-${level}"></span>
              <span class="ri-status-ft">${ftLabel}</span>
              <span class="ri-status-text ri-badge-${level}">${badgeText}</span>
            </a>`;
          }
          html += '</div>';
        }
        list.innerHTML = html;

        // 綁定展開/收合切換
        list.querySelectorAll('.dept-toggle-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const key = btn.dataset.typeKey;
            const sub = list.querySelector(`.dept-computer-list[data-type-list="${key}"]`);
            const isExpanded = btn.classList.contains('expanded');
            if (isExpanded) {
              btn.classList.remove('expanded');
              sub.classList.remove('show');
            } else {
              btn.classList.add('expanded');
              sub.classList.add('show');
            }
          });
        });
      } catch (e) {
        document.getElementById('related-instruments-list').innerHTML = '<p style="color:#64748b;font-size:0.78rem;">無法載入</p>';
      }
    }

    // ── 電腦模式資料載入 ──────────────────────────────────
    async function loadComputerData(range) {
      if (!IP) return;
      const bar = document.getElementById('computer-status-bar');
      bar.className = 'status-bar hidden';

      try {
        const sysData = await fetchSystemHistory(IP, range);
        compRenderSystemCharts(sysData);
      } catch (err) {
        bar.textContent = err.type === 'timeout' ? '請求逾時' : `載入失敗：${err.message}`;
        bar.className = 'status-bar error';
      }
    }

    // ── 時間範圍按鈕（header） ────────────────────────────
    document.querySelectorAll('#header-range-bar .range-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#header-range-bar .range-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        _currentRange = btn.dataset.range;
        loadComputerData(_currentRange);
      });
    });

    // ── 初始化 ───────────────────────────────────────────
    loadComputerNav();
    loadRelatedInstruments();
    loadComputerData(_currentRange);

  } else {
    // ── Instrument mode (default) ──────────────────────────

    // 時間範圍按鈕（儀器模式內部）
    document.querySelectorAll('#instrument-range-bar .range-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#instrument-range-bar .range-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        _currentRange = btn.dataset.range;
        loadAll(_currentRange);
      });
    });

    // 初始載入
    loadAll(_currentRange);
  }
})();
