"use strict";
// 「看附近」功能：開啟頁面時自動定位、列出附近 500 公尺的裁罰公司、依風險等級篩選。
// 依賴 app.js 的全域變數：map, overviewLocations, overviewReady, riskFilter, companyMarkers,
// companyPointZoom, regionMode, renderOverview, riskLevel, companyPage, filterLocationEmployers, mapParams。

(function () {
  const LIST_MIN_ZOOM = 12;
  const PAGE_SIZE = 60;
  const NEARBY_RADIUS = 500; // 公尺

  const locateBtn = document.getElementById("locate-me");
  const locateLabel = document.getElementById("locate-label") || locateBtn;
  const locateFab = document.getElementById("locate-fab");
  const filterBox = document.getElementById("risk-filter");
  const listPanel = document.getElementById("nearby-list");
  const listTitle = document.getElementById("nearby-title");
  const listSummary = document.getElementById("nearby-summary");
  const listItems = document.getElementById("nearby-items");
  const sortSelect = document.getElementById("nearby-sort");
  const toggleListBtn = document.getElementById("toggle-list");
  if (!listPanel || !locateBtn) return;

  const userLayer = L.layerGroup().addTo(map);
  let userPos = null;
  let nearbyMode = false; // true：列出「我附近 500 公尺」；false：列出畫面內的公司
  let shown = PAGE_SIZE;
  let pendingOpen = null;

  // ---- 開啟公司詳細資料 ----
  // 嵌在 App 裡時，通知外層頁面用彈出視窗顯示；單獨開啟地圖時直接換頁。
  const inFrame = window.parent && window.parent !== window;
  function openCompanyDetail(name, event) {
    if (!inFrame) return;
    try {
      window.parent.postMessage({ type: "worksafe:open-company", name }, window.location.origin);
      if (event) event.preventDefault();
    } catch {
      // 無法通知外層時，維持原本的連結換頁
    }
  }
  if (inFrame) {
    // 地圖彈出框裡的「完整裁罰紀錄與 AI 分析」等公司連結也改成彈出視窗
    document.addEventListener("click", event => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!link) return;
      const url = new URL(link.getAttribute("href"), window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname !== "/company" && url.pathname !== "/static/company.html") return;
      const name = url.searchParams.get("name");
      if (name) openCompanyDetail(name, event);
    });
  }

  function distanceMeters(lat1, lon1, lat2, lon2) {
    const r = 6371000, rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(a));
  }

  function formatDistance(m) {
    return m < 1000 ? `${Math.round(m / 10) * 10} 公尺` : `${(m / 1000).toFixed(1)} 公里`;
  }

  function collectEmployers(test) {
    const items = [];
    for (const raw of overviewLocations) {
      if (!test(raw[0], raw[1])) continue;
      const location = filterLocationEmployers(raw);
      if (!location) continue;
      for (const [name, address, count, score] of location[2]) {
        items.push({ name, address, count, score, lat: location[0], lon: location[1] });
      }
    }
    return items;
  }

  function visibleEmployers() {
    const bounds = map.getBounds();
    return collectEmployers((lat, lon) => bounds.contains([lat, lon]));
  }

  function nearbyEmployers() {
    // 先用經緯度粗篩，再算實際距離
    const dLat = NEARBY_RADIUS / 111000;
    const dLon = dLat / Math.cos(userPos.lat * Math.PI / 180);
    return collectEmployers((lat, lon) =>
      Math.abs(lat - userPos.lat) <= dLat && Math.abs(lon - userPos.lng) <= dLon &&
      distanceMeters(userPos.lat, userPos.lng, lat, lon) <= NEARBY_RADIUS);
  }

  function referencePoint() {
    if (userPos && (nearbyMode || map.getBounds().contains(userPos))) return { lat: userPos.lat, lon: userPos.lng, mine: true };
    const c = map.getCenter();
    return { lat: c.lat, lon: c.lng, mine: false };
  }

  function sortItems(items, ref) {
    for (const item of items) item.dist = distanceMeters(ref.lat, ref.lon, item.lat, item.lon);
    const key = sortSelect.value;
    const scoreOf = item => (Number.isFinite(item.score) ? item.score : -1);
    if (key === "score") items.sort((a, b) => scoreOf(b) - scoreOf(a) || a.dist - b.dist);
    else if (key === "count") items.sort((a, b) => b.count - a.count || a.dist - b.dist);
    else items.sort((a, b) => a.dist - b.dist);
    return items;
  }

  function openCompany(item) {
    const key = `${item.lat},${item.lon}`;
    pendingOpen = key;
    if (map.getZoom() >= companyPointZoom && map.getBounds().contains([item.lat, item.lon])) {
      map.panTo([item.lat, item.lon]);
      openPending();
    } else {
      map.setView([item.lat, item.lon], companyPointZoom);
    }
  }

  function openPending() {
    if (!pendingOpen) return;
    const marker = companyMarkers.get(pendingOpen);
    if (marker) {
      pendingOpen = null;
      marker.openPopup();
    }
  }

  // ---- 最新一筆裁罰：卡片捲到畫面內才查詢，結果暫存 ----
  const latestCache = new Map();
  const latestQueue = [];
  let latestRunning = 0;
  const LATEST_CONCURRENCY = 3;

  function fetchLatest(name) {
    if (latestCache.has(name)) return latestCache.get(name);
    const promise = new Promise((resolve, reject) => {
      latestQueue.push({ name, resolve, reject });
      pumpLatest();
    });
    latestCache.set(name, promise);
    promise.catch(() => latestCache.delete(name)); // 失敗時下次可重試
    return promise;
  }

  function pumpLatest() {
    while (latestRunning < LATEST_CONCURRENCY && latestQueue.length) {
      const job = latestQueue.shift();
      latestRunning += 1;
      fetch("/api/analyze-company", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company_name: job.name, generate_ai: false }),
      })
        .then(async response => {
          if (!response.ok) throw new Error("status " + response.status);
          const data = await response.json();
          job.resolve({ latest: (data.penalty_cases || [])[0] || null, risk: data.risk || null });
        })
        .catch(job.reject)
        .finally(() => { latestRunning -= 1; pumpLatest(); });
    }
  }

  function fineLabel(fine) {
    if (fine === null || fine === undefined || fine === "") return "未提供";
    const n = Number(String(fine).replace(/[,，\s元]/g, ""));
    return Number.isFinite(n) ? `${n.toLocaleString("zh-TW")} 元` : String(fine);
  }

  function fillLatest(box, item) {
    box.textContent = "正在載入最新一筆裁罰…";
    fetchLatest(item.name).then(({ latest }) => {
      box.replaceChildren();
      const title = document.createElement("div");
      title.className = "nearby-latest-title";
      title.textContent = "最新一筆裁罰";
      box.append(title);
      if (!latest) {
        box.append("查無可顯示的公告內容。");
        return;
      }
      const rows = [
        ["違規時間", latest.date || "未提供"],
        ["違規法令", latest.law || "未提供"],
        ["罰款金額", fineLabel(latest.fine)],
      ];
      for (const [k, v] of rows) {
        const row = document.createElement("div");
        row.className = "nearby-latest-row";
        const key = document.createElement("span");
        key.className = "k";
        key.textContent = k;
        const value = document.createElement("span");
        value.className = "v";
        value.textContent = v;
        row.append(key, value);
        box.append(row);
      }
    }).catch(() => {
      box.replaceChildren("暫時無法載入最新一筆裁罰。");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "quiet-btn nearby-retry";
      retry.textContent = "重試";
      retry.addEventListener("click", () => fillLatest(box, item));
      box.append(" ", retry);
    });
  }

  const latestObserver = "IntersectionObserver" in window
    ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        latestObserver.unobserve(entry.target);
        entry.target._load?.();
      }
    }, { root: listItems, rootMargin: "200px 0px" })
    : null;

  function renderItem(item, ref) {
    const li = document.createElement("li");
    li.className = "nearby-item";
    const level = riskLevel(item.score);

    const head = document.createElement("button");
    head.type = "button";
    head.className = "nearby-head";
    head.title = "在地圖上顯示這家公司";
    const name = document.createElement("span");
    name.className = "nearby-name";
    name.textContent = item.name;
    head.append(name);
    head.addEventListener("click", () => openCompany(item));

    const addr = document.createElement("p");
    addr.className = "nearby-addr";
    addr.textContent = item.address;

    const stats = document.createElement("div");
    stats.className = "nearby-stats";
    const score = document.createElement("span");
    score.className = `nearby-stat nearby-score risk-${level.color}`;
    score.textContent = Number.isFinite(item.score)
      ? `違規分數 ${Math.round(item.score)}（${level.label}風險）`
      : "違規分數 待計分";
    const count = document.createElement("span");
    count.className = "nearby-stat";
    count.textContent = `違規 ${item.count} 次`;
    const dist = document.createElement("span");
    dist.className = "nearby-stat nearby-dist";
    dist.textContent = `${ref.mine ? "距離你" : "距畫面中心"} ${formatDistance(item.dist)}`;
    stats.append(score, count, dist);

    const latest = document.createElement("div");
    latest.className = "nearby-latest";
    latest.textContent = "最新一筆裁罰載入中…";
    latest._load = () => fillLatest(latest, item);
    if (latestObserver) latestObserver.observe(latest);
    else latest._load();

    const link = document.createElement("a");
    link.href = companyPage(item.name);
    link.target = "_top";
    link.className = "nearby-link";
    link.textContent = "完整裁罰紀錄與 AI 分析 →";
    link.addEventListener("click", event => openCompanyDetail(item.name, event));

    li.append(head, addr, stats, latest, link);
    return li;
  }

  function modeSwitch(label, handler) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quiet-btn nearby-mode";
    btn.textContent = label;
    btn.addEventListener("click", handler);
    return btn;
  }

  function updateList() {
    listItems.replaceChildren();
    if (!overviewLocations.length) {
      listSummary.textContent = "公司位置資料還沒載入，無法列出附近公司。";
      return;
    }
    if (regionMode) {
      listSummary.textContent = "目前顯示縣市統計。按「顯示門牌點位」回到公司地圖。";
      return;
    }

    let items;
    if (nearbyMode && userPos) {
      if (listTitle) listTitle.textContent = `我附近 ${NEARBY_RADIUS} 公尺的裁罰公司`;
      items = nearbyEmployers();
      listSummary.replaceChildren(items.length
        ? `共 ${items.length.toLocaleString("zh-TW")} 家符合篩選的裁罰公司　`
        : `附近 ${NEARBY_RADIUS} 公尺內沒有符合篩選的裁罰公司。　`,
      modeSwitch("改看畫面內的公司", () => { nearbyMode = false; scheduleUpdate(); }));
    } else {
      if (listTitle) listTitle.textContent = "這一帶的裁罰公司";
      items = visibleEmployers();
      const back = userPos ? modeSwitch(`回到我附近 ${NEARBY_RADIUS} 公尺`, () => {
        nearbyMode = true;
        map.setView(userPos, 16);
        scheduleUpdate();
      }) : null;
      if (map.getZoom() < LIST_MIN_ZOOM) {
        listSummary.replaceChildren(`畫面內有 ${items.length.toLocaleString("zh-TW")} 家符合篩選的裁罰公司。放大地圖到鄉鎮範圍，或按「定位我附近」，就會列出清單。`);
        if (back) listSummary.append("　", back);
        return;
      }
      listSummary.replaceChildren(items.length
        ? `畫面內 ${items.length.toLocaleString("zh-TW")} 家符合篩選的裁罰公司`
        : "這個範圍內沒有符合篩選的裁罰公司。可以拖曳或縮小地圖看看。");
      if (back) listSummary.append("　", back);
    }

    const ref = referencePoint();
    sortItems(items, ref);
    const frag = document.createDocumentFragment();
    for (const item of items.slice(0, shown)) frag.append(renderItem(item, ref));
    listItems.append(frag);
    if (items.length > shown) {
      const more = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quiet-btn nearby-more";
      btn.textContent = `顯示更多（還有 ${items.length - shown} 家）`;
      btn.addEventListener("click", () => { shown += PAGE_SIZE; updateList(); });
      more.append(btn);
      listItems.append(more);
    }
  }

  let lastListKey = "";
  function scheduleUpdate() {
    // 附近模式下清單只跟定位點有關，拖曳地圖時不用重畫（避免一直重新載入）
    const key = nearbyMode && userPos
      ? `near|${userPos.lat},${userPos.lng}|${sortSelect.value}|${[...riskFilter].join()}|${regionMode}`
      : `view|${map.getBounds().toBBoxString()}|${map.getZoom()}|${sortSelect.value}|${[...riskFilter].join()}|${regionMode}`;
    if (key !== lastListKey) {
      lastListKey = key;
      shown = PAGE_SIZE;
      updateList();
    }
    openPending();
  }
  function forceUpdate() { lastListKey = ""; scheduleUpdate(); }

  // ---- 定位我附近 ----
  function showUser(lat, lon, accuracy) {
    userPos = L.latLng(lat, lon);
    nearbyMode = true;
    userLayer.clearLayers();
    L.circle(userPos, { radius: NEARBY_RADIUS, color: "#494A73", weight: 2, dashArray: "6 6", fillColor: "#C9C9D8", fillOpacity: 0.18, interactive: false }).addTo(userLayer);
    if (accuracy && accuracy < NEARBY_RADIUS) {
      L.circle(userPos, { radius: accuracy, color: "#494A73", weight: 0, fillColor: "#494A73", fillOpacity: 0.12, interactive: false }).addTo(userLayer);
    }
    L.circleMarker(userPos, { radius: 8, color: "#F5F4EF", weight: 3, fillColor: "#494A73", fillOpacity: 1 })
      .bindTooltip(`你的位置（虛線圈為 ${NEARBY_RADIUS} 公尺範圍）`).addTo(userLayer);
    sortSelect.value = "distance";
    map.setView(userPos, 16);
    forceUpdate();
  }

  function locate(auto) {
    if (!("geolocation" in navigator)) {
      if (!auto) listSummary.textContent = "這個瀏覽器不支援定位。可以直接拖曳、放大地圖到你想看的地方。";
      return;
    }
    locateBtn.disabled = true;
    locateLabel.textContent = "定位中…";
    if (auto) listSummary.textContent = "正在取得你的位置…";
    navigator.geolocation.getCurrentPosition(pos => {
      locateBtn.disabled = false;
      locateLabel.textContent = "定位我附近";
      const { latitude, longitude, accuracy } = pos.coords;
      if (latitude < 21.5 || latitude > 26.6 || longitude < 118 || longitude > 122.5) {
        listSummary.textContent = "你目前的位置不在台灣範圍內。可以直接拖曳、放大地圖到想看的地方。";
        return;
      }
      overviewReady.then(() => showUser(latitude, longitude, accuracy));
    }, err => {
      locateBtn.disabled = false;
      locateLabel.textContent = "定位我附近";
      if (auto) { forceUpdate(); return; }
      listSummary.textContent = err.code === 1
        ? "沒有取得定位權限。請在瀏覽器網址列旁允許「位置」，或直接拖曳、放大地圖。"
        : "暫時無法取得你的位置。可以直接拖曳、放大地圖到你想看的地方。";
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  locateBtn.addEventListener("click", () => locate(false));
  locateFab?.addEventListener("click", () => locate(false));

  // 開啟頁面時：沒有指定要看哪家公司，且定位權限沒有被拒絕，就直接定位
  function autoLocate() {
    if (mapParams.get("q")?.trim() || mapParams.get("addr")?.trim()) return;
    if (!("geolocation" in navigator)) return;
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: "geolocation" })
        .then(status => { if (status.state !== "denied") locate(true); })
        .catch(() => locate(true));
    } else {
      locate(true);
    }
  }

  // ---- 外層頁面要求「移到某家公司」（公司彈出視窗的「點我看位置」）----
  function openMarkerByName(name) {
    const clean = name.replace(/\s+/g, "");
    for (const marker of companyMarkers.values()) {
      const title = (marker.options.title || "").replace(/\s+/g, "");
      if (title.includes(clean)) {
        // 資料框往上移，讓出位置給在點上跳的調查員；關掉後恢復原本位置
        const popup = marker.getPopup();
        if (popup) {
          const original = popup.options.offset;
          popup.options.offset = L.point(0, -64);
          marker.once("popupclose", () => { popup.options.offset = original; });
        }
        marker.openPopup();
        return marker;
      }
    }
    return null;
  }

  // 定位到的公司加上閃爍光圈，直到資料框關掉或換下一家公司
  const pulseLayer = L.layerGroup().addTo(map);
  // 調查員站在定位點上跳：放在比公司點位高、比資料框低的圖層
  map.createPane("investigatorPane").style.zIndex = 650;
  let investigator = "female";
  try { const saved = localStorage.getItem("worksafe.investigator"); if (saved === "male") investigator = "male"; } catch {}
  function showPulse(latlng) {
    pulseLayer.clearLayers();
    const who = investigator === "male" ? "boy" : "girl";
    L.marker(latlng, {
      icon: L.divIcon({
        className: "focus-runner",
        html: `<span class="runner-shadow"></span><span class="runner-body">`
          + `<img class="runner-frame runner-frame-1" src="/static/img/${who}_1.png" alt="">`
          + `<img class="runner-frame runner-frame-2" src="/static/img/${who}_2.png" alt=""></span>`,
        iconSize: [48, 72],
        iconAnchor: [24, 68],
      }),
      pane: "investigatorPane",
      interactive: false,
      keyboard: false,
    }).addTo(pulseLayer);
    L.marker(latlng, {
      icon: L.divIcon({
        className: "focus-pulse",
        html: '<span class="focus-ring"></span><span class="focus-ring focus-ring-2"></span><span class="focus-core"></span>',
        iconSize: [80, 80],
      }),
      interactive: false,
      keyboard: false,
      zIndexOffset: -1000,
    }).addTo(pulseLayer);
  }
  // 地圖上方的提示訊息（定位中、找不到地址）
  const toast = document.createElement("div");
  toast.className = "map-toast";
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  toast.hidden = true;
  document.querySelector(".map-body")?.append(toast);
  let toastTimer = null;
  function showToast(text, ms) {
    clearTimeout(toastTimer);
    toast.textContent = text;
    toast.hidden = false;
    if (ms) toastTimer = setTimeout(() => { toast.hidden = true; }, ms);
  }

  async function focusCompany(name, who) {
    if (who === "male" || who === "female") investigator = who;
    nearbyMode = false; // 清單改列公司附近，不再固定在「我附近」
    showToast(`正在定位「${name}」…`);
    await overviewReady;
    map.closePopup();
    let found = false;
    try { found = await focusCompanyByQuery(name, ""); } catch { found = false; }
    if (!found) {
      showToast(`找不到「${name}」可以定位的登記地址，無法在地圖上標出位置。`, 7000);
      return;
    }
    showToast(`已定位到「${name}」`, 2500);
    // 地圖移動、重畫點位後再打開這家公司的資料框
    setTimeout(() => {
      forceUpdate();
      const marker = openMarkerByName(name);
      showPulse(marker ? marker.getLatLng() : map.getCenter());
      if (marker) marker.once("popupclose", () => setTimeout(() => pulseLayer.clearLayers(), 4000));
    }, 400);
  }
  window.addEventListener("message", event => {
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (data && data.type === "worksafe:focus-company" && typeof data.name === "string" && data.name.trim()) {
      void focusCompany(data.name.trim().slice(0, 66), data.investigator);
    }
  });

  // ---- 風險篩選 ----
  for (const btn of filterBox.querySelectorAll("button[data-level]")) {
    btn.addEventListener("click", () => {
      const level = btn.dataset.level;
      if (riskFilter.has(level)) {
        if (riskFilter.size === 1) return; // 至少保留一種
        riskFilter.delete(level);
      } else {
        riskFilter.add(level);
      }
      btn.setAttribute("aria-pressed", String(riskFilter.has(level)));
      map.closePopup();
      renderOverview();
      forceUpdate();
    });
  }

  sortSelect.addEventListener("change", forceUpdate);
  toggleListBtn?.addEventListener("click", () => {
    const collapsed = listPanel.classList.toggle("collapsed");
    toggleListBtn.setAttribute("aria-expanded", String(!collapsed));
    toggleListBtn.textContent = collapsed ? "顯示清單" : "收起清單";
    setTimeout(() => map.invalidateSize(), 50);
  });

  // 版面在地圖建立後才定案（清單、工具列），要讓 Leaflet 重新量一次地圖大小。
  const refreshSize = () => map.invalidateSize();
  setTimeout(refreshSize, 0);
  window.addEventListener("resize", refreshSize);

  map.on("moveend", scheduleUpdate);
  document.getElementById("show-regions")?.addEventListener("click", () => setTimeout(forceUpdate, 0));
  document.getElementById("reset-map")?.addEventListener("click", () => { nearbyMode = false; setTimeout(forceUpdate, 0); });
  overviewReady.then(() => { refreshSize(); forceUpdate(); });
  listSummary.textContent = "正在載入公司位置…";
  autoLocate();
})();
