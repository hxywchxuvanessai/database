"use strict";
// 「看附近」功能：定位我附近、目前畫面內的公司清單、依風險等級篩選。
// 依賴 app.js 的全域變數：map, overviewLocations, overviewReady, riskFilter, companyMarkers,
// companyPointZoom, regionMode, renderOverview, riskLevel, companyPage, filterLocationEmployers。

(function () {
  const LIST_MIN_ZOOM = 12;
  const PAGE_SIZE = 60;

  const locateBtn = document.getElementById("locate-me");
  const filterBox = document.getElementById("risk-filter");
  const listPanel = document.getElementById("nearby-list");
  const listSummary = document.getElementById("nearby-summary");
  const listItems = document.getElementById("nearby-items");
  const sortSelect = document.getElementById("nearby-sort");
  const toggleListBtn = document.getElementById("toggle-list");
  if (!listPanel || !locateBtn) return;

  const userLayer = L.layerGroup().addTo(map);
  let userPos = null;
  let shown = PAGE_SIZE;
  let pendingOpen = null;

  function distanceMeters(lat1, lon1, lat2, lon2) {
    const r = 6371000, rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(a));
  }

  function formatDistance(m) {
    return m < 1000 ? `${Math.round(m / 10) * 10} 公尺` : `${(m / 1000).toFixed(1)} 公里`;
  }

  function visibleEmployers() {
    const bounds = map.getBounds();
    const items = [];
    for (const raw of overviewLocations) {
      if (!bounds.contains([raw[0], raw[1]])) continue;
      const location = filterLocationEmployers(raw);
      if (!location) continue;
      for (const [name, address, count, score] of location[2]) {
        items.push({ name, address, count, score, lat: location[0], lon: location[1] });
      }
    }
    return items;
  }

  function referencePoint() {
    if (userPos && map.getBounds().contains(userPos)) return { lat: userPos.lat, lon: userPos.lng, mine: true };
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

  function renderItem(item, ref) {
    const li = document.createElement("li");
    li.className = "nearby-item";
    const level = riskLevel(item.score);

    const head = document.createElement("button");
    head.type = "button";
    head.className = "nearby-head";
    head.title = "在地圖上顯示這家公司";
    const badge = document.createElement("span");
    badge.className = `nearby-badge risk-${level.color}`;
    badge.textContent = Number.isFinite(item.score) ? String(Math.round(item.score)) : "—";
    const name = document.createElement("span");
    name.className = "nearby-name";
    name.textContent = item.name;
    head.append(badge, name);
    head.addEventListener("click", () => openCompany(item));

    const meta = document.createElement("p");
    meta.className = "nearby-meta";
    meta.textContent = `${level.label === "尚未計算" ? "待計分" : level.label + "風險"} · 裁罰 ${item.count} 筆 · ${ref.mine ? "距離你" : "距畫面中心"} ${formatDistance(item.dist)}`;

    const addr = document.createElement("p");
    addr.className = "nearby-addr";
    addr.textContent = item.address;

    const link = document.createElement("a");
    link.href = companyPage(item.name);
    link.target = "_top";
    link.className = "nearby-link";
    link.textContent = "看完整裁罰紀錄 →";

    li.append(head, meta, addr, link);
    return li;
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
    const items = visibleEmployers();
    if (map.getZoom() < LIST_MIN_ZOOM) {
      listSummary.textContent = `畫面內有 ${items.length.toLocaleString("zh-TW")} 家符合篩選的裁罰公司。放大地圖到鄉鎮範圍，或按「📍 我附近」，就會列出清單。`;
      return;
    }
    const ref = referencePoint();
    sortItems(items, ref);
    listSummary.textContent = items.length
      ? `畫面內 ${items.length.toLocaleString("zh-TW")} 家符合篩選的裁罰公司`
      : "這個範圍內沒有符合篩選的裁罰公司。可以拖曳或縮小地圖看看。";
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

  function scheduleUpdate() {
    shown = PAGE_SIZE;
    updateList();
    openPending();
  }

  // ---- 定位我附近 ----
  function showUser(lat, lon, accuracy) {
    userPos = L.latLng(lat, lon);
    userLayer.clearLayers();
    L.circle(userPos, { radius: 1000, color: "#2563eb", weight: 1, fillOpacity: 0.06, interactive: false }).addTo(userLayer);
    if (accuracy && accuracy < 1000) {
      L.circle(userPos, { radius: accuracy, color: "#2563eb", weight: 0, fillOpacity: 0.12, interactive: false }).addTo(userLayer);
    }
    L.circleMarker(userPos, { radius: 8, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 })
      .bindTooltip("你的位置（藍圈為 1 公里範圍）").addTo(userLayer);
    sortSelect.value = "distance";
    map.setView(userPos, 15);
  }

  locateBtn.addEventListener("click", () => {
    if (!("geolocation" in navigator)) {
      listSummary.textContent = "這個瀏覽器不支援定位。可以直接拖曳、放大地圖到你想看的地方。";
      return;
    }
    locateBtn.disabled = true;
    locateBtn.textContent = "定位中…";
    navigator.geolocation.getCurrentPosition(pos => {
      locateBtn.disabled = false;
      locateBtn.textContent = "📍 我附近";
      const { latitude, longitude, accuracy } = pos.coords;
      if (latitude < 21.5 || latitude > 26.6 || longitude < 118 || longitude > 122.5) {
        listSummary.textContent = "你目前的位置不在台灣範圍內。可以直接拖曳、放大地圖到想看的地方。";
        return;
      }
      showUser(latitude, longitude, accuracy);
    }, err => {
      locateBtn.disabled = false;
      locateBtn.textContent = "📍 我附近";
      listSummary.textContent = err.code === 1
        ? "沒有取得定位權限。請在瀏覽器網址列旁允許「位置」，或直接拖曳、放大地圖。"
        : "暫時無法取得你的位置。可以直接拖曳、放大地圖到你想看的地方。";
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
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
      scheduleUpdate();
    });
  }

  sortSelect.addEventListener("change", scheduleUpdate);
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
  document.getElementById("show-regions")?.addEventListener("click", () => setTimeout(scheduleUpdate, 0));
  overviewReady.then(() => { refreshSize(); scheduleUpdate(); });
  listSummary.textContent = "正在載入公司位置…";
})();
