
"use strict";

const mapParams = new URLSearchParams(window.location.search);
if (mapParams.get("embed") === "1") {
  document.body.classList.add("embedded-map");
  if (mapParams.get("q")?.trim()) document.body.classList.add("with-results");
}

// =====================================
// 1. 初始化 Leaflet 地圖
// =====================================

const taiwanBounds = [[21.85, 118.15], [26.40, 122.15]];
const map = L.map("map").fitBounds(taiwanBounds, { padding: [16, 16], maxZoom: 8 });

L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);


// =====================================
// 2. 取得 HTML 元素
// =====================================

const form = document.getElementById("search-form");
const keywordInput = document.getElementById("keyword");
const searchButton = document.getElementById("search-btn");
const statusLine = document.getElementById("status");
const resultsContainer = document.getElementById("results");

const markerLayer = L.layerGroup().addTo(map);
const overviewLayer = L.layerGroup().addTo(map);
const markersByAddress = new Map();
const coverage = document.getElementById("map-coverage");
let overviewLocations = [];
let overviewRegions = {};
const overviewAddresses = new Map();
const overviewCompanies = new Map();
const companyPointZoom = 17;
// 地圖上同一區域少於這個數量的公司時，不再合併成數字圓圈，直接顯示每個點位
const CLUSTER_MIN_COUNT = 20;
// Risk levels currently shown on the overview map and in the nearby list (see nearby.js).
const riskFilter = new Set(["high", "medium", "low", "unknown"]);
// Company-level markers currently drawn, keyed by "lat,lon", so the nearby list can open them.
const companyMarkers = new Map();

function filterLocationEmployers(location) {
  const employers = location[2].filter(employer => riskFilter.has(riskLevel(employer[3]).color));
  return employers.length ? [location[0], location[1], employers] : null;
}
const regionButton = document.getElementById("show-regions");
let regionMode = false;
// Approximate label anchors; regional markers represent counts, not addresses.
const countyAnchors = {
  台北市: [25.08, 121.56], 新北市: [24.91, 121.47], 基隆市: [25.16, 121.76],
  桃園市: [24.93, 121.26], 新竹市: [24.80, 120.96], 新竹縣: [24.72, 121.13],
  苗栗縣: [24.51, 120.86], 台中市: [24.23, 120.83], 彰化縣: [24.01, 120.48],
  南投縣: [23.89, 120.92], 雲林縣: [23.70, 120.39], 嘉義縣: [23.46, 120.31],
  嘉義市: [23.48, 120.48], 台南市: [23.20, 120.33], 高雄市: [22.92, 120.50],
  屏東縣: [22.47, 120.63], 宜蘭縣: [24.68, 121.74], 花蓮縣: [23.80, 121.49],
  台東縣: [22.86, 121.13], 澎湖縣: [23.57, 119.56], 金門縣: [24.44, 118.33],
  連江縣: [26.16, 119.95],
};

let currentRequestId = 0;
let geoBusy = false;
let lastGeoRequest = 0;

function companyPage(name) {
  const page = mapParams.get("app") === "1" ? "/company" : "/static/company.html";
  return page + "?name=" + encodeURIComponent(name);
}

function recordCompanyLink(record) {
  const link = document.createElement("a");
  link.href = companyPage(recordCompanyName(record));
  link.target = "_top";
  link.textContent = "完整裁罰紀錄與 AI 分析";
  return link;
}

function recordCompanyName(record) {
  return record.business_name || (record.employer_name || "").replace(/\s*[(（][^()（）]*[)）]\s*$/, "").trim();
}

function riskLevel(score) {
  if (!Number.isFinite(score)) return { color: "unknown", label: "尚未計算" };
  if (score >= 60) return { color: "high", label: "高" };
  if (score >= 30) return { color: "medium", label: "中" };
  return { color: "low", label: "低" };
}

function companyDetailsPanel(name) {
  const details = document.createElement("div");
  details.className = "company-map-details";
  details.setAttribute("aria-live", "polite");
  details.textContent = "正在載入裁罰摘要…";
  fetch("/api/analyze-company", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_name: name, generate_ai: false }),
  }).then(async response => {
    if (!response.ok) throw new Error("Cannot load penalty details");
    const data = await response.json();
    details.replaceChildren();
    if (data.risk) {
      addPopupLine(details, `避雷指數 ${data.risk.score}／100 · ${data.risk.level}級 · ${data.risk.case_count} 筆去重案件`, true);
    }
    addPopupLine(details, `候選裁罰紀錄 ${data.record_count} 筆`);
    for (const item of (data.penalty_cases || []).slice(0, 3)) {
      addPopupLine(details, [item.date, item.number].filter(Boolean).join(" · ") || "處分日期未提供", true);
      if (item.law) addPopupLine(details, item.law);
      if (item.content) addPopupLine(details, item.content);
    }
  }).catch(() => {
    details.textContent = "暫時無法載入裁罰摘要，可從公司頁重試。";
  });
  return details;
}

function overviewPopup(locations) {
  const content = document.createElement("div");
  content.className = "overview-popup";
  for (const [, , employers] of locations) {
    for (const [name, address, count, score] of employers) {
      const item = document.createElement("p");
      const title = document.createElement("a");
      title.textContent = name;
      title.href = companyPage(name);
      title.target = "_top";
      item.append(title, document.createElement("br"), address, document.createElement("br"),
        `裁罰案件 ${count} 筆 · 避雷指數 ${score ?? "—"}（${riskLevel(score).label}）`);
      content.append(item);
      const open = document.createElement("a");
      open.href = title.href;
      open.target = "_top";
      open.textContent = "完整裁罰紀錄與 AI 分析";
      if (locations[0][2].length === 1) {
        content.append(companyDetailsPanel(name), open);
      } else {
        const reveal = document.createElement("button");
        reveal.type = "button";
        reveal.className = "quiet-btn";
        reveal.textContent = "查看裁罰摘要";
        reveal.addEventListener("click", () => reveal.replaceWith(companyDetailsPanel(name)), { once: true });
        content.append(reveal, " ", open);
      }
    }
  }
  return content;
}

function renderOverview() {
  if (!map.hasLayer(overviewLayer)) return;
  overviewLayer.clearLayers();
  companyMarkers.clear();
  if (regionMode) {
    for (const [county, [total, mapped]] of Object.entries(overviewRegions)) {
      if (!countyAnchors[county]) continue;
      const popup = document.createElement("p");
      popup.textContent = `${county}：${total.toLocaleString("zh-TW")} 個雇主有唯一候選營登地址，${mapped.toLocaleString("zh-TW")} 個已有門牌點位。標記代表縣市統計。`;
      L.marker(countyAnchors[county], {
        icon: L.divIcon({ className: "overview-pin risk-unknown", html: String(total), iconSize: [46, 32] }),
        title: `${county}縣市統計`,
      }).addTo(overviewLayer).bindPopup(popup, { autoPan: false });
    }
    return;
  }
  const bounds = map.getBounds().pad(0.15);
  const zoom = map.getZoom();
  const groups = new Map();
  for (const rawLocation of overviewLocations) {
    const location = filterLocationEmployers(rawLocation);
    if (!location) continue;
    const [lat, lon] = location;
    if (zoom >= companyPointZoom && !bounds.contains([lat, lon])) continue;
    const point = map.project([lat, lon], zoom);
    const key = zoom >= companyPointZoom ? `${lat},${lon}` : `${Math.floor(point.x / 64)},${Math.floor(point.y / 64)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(location);
  }
  // 單一門牌點位：依該點最高的避雷指數上色，點擊顯示公司資訊
  const addCompanyMarker = location => {
    const scores = location[2].map(employer => employer[3]).filter(Number.isFinite);
    const level = riskLevel(scores.length ? Math.max(...scores) : null);
    const marker = L.marker([location[0], location[1]], {
      icon: L.divIcon({ className: `overview-pin overview-company risk-${level.color}`, iconSize: [19, 19] }),
      title: `${location[2].map(employer => employer[0]).join("、")} · ${level.label}`,
    }).addTo(overviewLayer);
    marker.bindPopup(() => overviewPopup([location]), { maxWidth: 340, autoPan: false });
    companyMarkers.set(`${location[0]},${location[1]}`, marker);
  };
  for (const locations of groups.values()) {
    const count = locations.reduce((sum, [, , employers]) => sum + employers.length, 0);
    const groupBounds = L.latLngBounds(locations.map(([lat, lon]) => [lat, lon]));
    if (!bounds.intersects(groupBounds)) continue;
    const center = groupBounds.getCenter();
    // 區域內少於 20 家：直接畫出每個點位，不用一直點擊放大
    if (zoom < companyPointZoom && count >= CLUSTER_MIN_COUNT) {
      const size = count > 999 ? 56 : count > 99 ? 46 : 35;
      const marker = L.marker(center, {
        icon: L.divIcon({ className: "overview-pin overview-count", html: count.toLocaleString("zh-TW"), iconSize: [size, size] }),
        title: `區域內有 ${count} 家裁罰雇主，點擊放大`,
      }).addTo(overviewLayer);
      marker.on("click", () => {
        const fitZoom = map.getBoundsZoom(groupBounds, false, L.point(70, 70));
        map.setView(center, Math.min(companyPointZoom, Math.max(zoom + 1, fitZoom)));
      });
    } else {
      for (const location of locations) addCompanyMarker(location);
    }
  }
}

async function loadOverview() {
  coverage.hidden = false;
  coverage.textContent = "載入已比對門牌的裁罰雇主…";
  try {
    const response = await fetch("/static/company-locations.json");
    if (!response.ok) throw new Error("Map snapshot unavailable");
    const data = await response.json();
    overviewLocations = data.locations;
    overviewRegions = data.regions || {};
    regionButton.disabled = Object.keys(overviewRegions).length === 0;
    for (const [lat, lon, employers] of overviewLocations) {
      for (const [name, address, , score] of employers) {
        overviewCompanies.set(name, score);
        overviewAddresses.set(address, {
          lat, lon, display_name: address, source: data.sources.join("、"), accuracy: "geocoded"
        });
      }
    }
    const n = value => value.toLocaleString("zh-TW");
    const sourceText = data.sources.length > 3 ? `${data.sources.length} 個縣市政府的門牌座標開放資料` : data.sources.join("、");
    coverage.textContent = `已在地圖標示 ${n(data.mappedEmployers)} 家裁罰公司（有唯一候選地址的共 ${n(data.matchedAddresses)} 家）。座標來源：${sourceText}。`;
    coverage.title = "點位是候選營業登記地址，實際違規地點以原始裁罰資料為準。座標來源：" + data.sources.join("、");
renderOverview();
focusCompanyByQuery(mapParams.get("q") || "", mapParams.get("addr") || "");
} catch {
    coverage.textContent = "批次位置資料暫時無法載入。";
  }
}

map.on("moveend", renderOverview);
map.on("zoomend", () => {
  if (map.getZoom() >= companyPointZoom) markerLayer.addTo(map);
  else markerLayer.remove();
});

const permanentFocusLayer = L.layerGroup().addTo(map);
let permanentFocusState = null;
function renderPermanentFocusPin() {
  if (!permanentFocusState) return;
  const { lat, lon, html } = permanentFocusState;
  permanentFocusLayer.clearLayers();
  const halo = L.circleMarker([lat, lon], { radius: 14, color: '#494A73', weight: 2, fillColor: '#494A73', fillOpacity: 0.2, interactive: false });
  const dot = L.circleMarker([lat, lon], { radius: 8, color: '#F5F4EF', weight: 2.5, fillColor: '#494A73', fillOpacity: 1 });
  dot.bindPopup(html, { closeButton: true, autoPan: true });
  dot.on('click', () => dot.openPopup());
  halo.addTo(permanentFocusLayer);
  dot.addTo(permanentFocusLayer);
  if (!map.hasLayer(permanentFocusLayer)) permanentFocusLayer.addTo(map);
}
function setPermanentFocusPin(lat, lon, titleText, addrText, extraText) {
  if (typeof lat !== 'number' || typeof lon !== 'number' || Number.isNaN(lat) || Number.isNaN(lon)) return;
  const html = ['<div style=min-width:180px;line-height:1.5>', '<strong>' + String(titleText || '定位位置') + '</strong>', addrText ? '<div>地址：' + String(addrText) + '</div>' : '', '<div>座標：' + lat.toFixed(5) + ', ' + lon.toFixed(5) + '</div>', extraText ? '<div>' + String(extraText) + '</div>' : '', '</div>'].filter(Boolean).join('');
  permanentFocusState = { lat, lon, html };
  renderPermanentFocusPin();
}
map.on('zoomend moveend layerremove', () => { if (permanentFocusState) renderPermanentFocusPin(); });
const overviewReady = loadOverview();
focusCompanyByQuery(mapParams.get("q") || "", mapParams.get("addr") || "");
regionButton.addEventListener("click", () => {
  regionMode = !regionMode;
  map.closePopup();
  regionButton.setAttribute("aria-pressed", String(regionMode));
  regionButton.textContent = regionMode ? "顯示門牌點位" : "全台縣市統計";
  overviewLayer.addTo(map);
  if (regionMode) map.fitBounds(taiwanBounds, { padding: [16, 16], maxZoom: 8 });
  renderOverview();
});


// =====================================
// 3. 基本工具
// =====================================

function setStatus(message, isError = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle("error", isError);
}


function addInfo(container, label, text) {
  const row = document.createElement("div");
  row.className = "row-info";

  const k = document.createElement("span");
  k.className = "k";
  k.textContent = label;

  const v = document.createElement("span");
  v.className = "v";
  v.textContent = text ?? "未提供";

  row.append(k, v);
  container.append(row);
}


function asDate(value) {
  if (!value) return "未提供";

  return /^\d{8}$/.test(value)
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    : value;
}


function fineText(value) {
  if (value == null || String(value).trim() === "") {
    return "未提供";
  }

  const text = String(value).trim();

  return /[元圓]/.test(text) ? text : `${text} 元`;
}


function clearMap() {
  markerLayer.clearLayers();
  markersByAddress.clear();
}


function addPopupLine(popup, text, heading = false) {
  const elem = document.createElement("div");

  elem.className = heading
    ? "popup-line popup-heading"
    : "popup-line";

  elem.textContent = text;

  popup.append(elem);
}


// =====================================
// 4. 顯示地圖標記
// =====================================

function showMarker(record, geocode) {

  const companyLink = recordCompanyLink(record);
  const name = recordCompanyName(record);
  const score = overviewCompanies.get(name);
  const level = riskLevel(score);
  const key = JSON.stringify([record.business_address, companyLink.href]);

  const latitude = Number(geocode.lat);
  setTimeout(() => { if (Number.isFinite(Number(geocode.lat)) && Number.isFinite(Number(geocode.lon))) setPermanentFocusPin(Number(geocode.lat), Number(geocode.lon), name || record.business_name || "定位位置", record.business_address || "", Number.isFinite(score) ? "避雷指數 " + score + "／100 · " + level.label + "級" : ""); }, 0);
  const longitude = Number(geocode.lon);

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < 21.5 ||
    latitude > 25.5 ||
    longitude < 119 ||
    longitude > 123.5
  ) {
    throw new Error("地理編碼回傳無效座標");
  }

  const popup = document.createElement("div");

  addPopupLine(popup, record.employer_name, true);
  addPopupLine(popup, Number.isFinite(score) ? `避雷指數 ${score}／100 · ${level.label}級` : "避雷指數可在公司頁查詢");
  popup.append(companyLink);

  addPopupLine(
    popup,
    `候選登記地址：${record.business_address}`
  );

  addPopupLine(
    popup,
    `處分日期：${asDate(record.decision_on)}`
  );

  addPopupLine(
    popup,
    `違反法條：${record.violated_law || "未提供"}`
  );

  addPopupLine(
    popup,
    `罰鍰：${fineText(record.fine_amount)}`
  );

  addPopupLine(
    popup,
    `座標配對結果：${geocode.display_name || "未提供"}`
  );

  if (geocode.accuracy === "approximate") {

    addPopupLine(
      popup,
      `座標來源：${geocode.source}`
    );

    addPopupLine(
      popup,
      "注意：此為附近參考位置，並非公司門牌精確座標"
    );

  } else {

    addPopupLine(
      popup,
      `座標來源：${geocode.source || "OpenStreetMap Nominatim"}`
    );
  }

  addPopupLine(
    popup,
    "注意：公司名稱與登記地址均尚待人工核實，非已證實違規地點"
  );

  let marker = markersByAddress.get(key);

  if (marker) {

    marker.setLatLng([latitude, longitude]);
    marker.setPopupContent(popup);

  } else {

    marker = L.marker([latitude, longitude], {
      icon: L.divIcon({ className: `overview-pin overview-company risk-${level.color}`, iconSize: [23, 23] }),
      title: name,
      zIndexOffset: 100,
    }).addTo(markerLayer);

    marker.bindPopup(popup, {
      maxWidth: 320
    });

    markersByAddress.set(key, marker);
  }

  // 附近參考座標使用較低縮放，避免誤認為精確門牌
  map.setView([latitude, longitude], companyPointZoom);
  markerLayer.addTo(map);

  marker.openPopup();
}


// =====================================
// 5. 地址快取
// =====================================

function cachedGeocode(address) {

  try {

    const value = localStorage.getItem(
      `employerRadar:geo:${address}`
    );

    return value ? JSON.parse(value) : null;

  } catch {

    return null;
  }
}


function saveGeocode(address, value) {

  try {

    localStorage.setItem(
      `employerRadar:geo:${address}`,
      JSON.stringify(value)
    );

  } catch {

    // 儲存失敗不影響本次地圖顯示
  }
}


// =====================================
// 6. 地址標準化
// =====================================

function normalizeAddress(address) {

  return String(address || "")
    .normalize("NFKC")
    .replace(/臺/g, "台")
    .replace(/\s+/g, " ")
    .trim();
}


// =====================================
// 7. 建立多組地址搜尋條件
// =====================================

function buildAddressQueries(address) {

  const normalized = normalizeAddress(address);

  // 第一組：完整地址
  const fullAddress = normalized;

  // 第二組：移除樓層
  const noFloor = normalized.replace(
    /(?:地下)?\s*\d+\s*樓(?:之?\d+)?\s*$/,
    ""
  ).trim();

  // 保留縣市和鄉鎮市區，只移除行政區與街道之間的里、村名稱。
  const noNeighborhood = noFloor
    .replace(
      /^(.+?[縣市].+?[區鄉鎮市])\s*[\p{Script=Han}]{1,6}?[里村](?:\s*\d+鄰)?\s*(?=[\p{Script=Han}]+(?:大道|路|街|巷|弄))/u,
      "$1"
    )
    .replace(/\s+/g, " ")
    .trim();

  // 第四組：移除「巷、弄」後的門牌，只保留到「路/街/大道」
  const roadOnly = noNeighborhood
    .replace(/\d+(?:之\d+)?巷.*$/, "")
    .replace(/\d+(?:之\d+)?號.*$/, "")
    .trim();

  // 第五組：只保留「縣市＋行政區」作為最後保底
  const districtOnly = (noNeighborhood.match(/^(.+?[縣市].+?[區鄉鎮市])/) || [])[1] || "";

  // 去除重複搜尋條件
  return [...new Set([
    fullAddress,
    noFloor,
    noNeighborhood,
    roadOnly,
    districtOnly
  ])]
    .filter(Boolean)
    .map(item => `${item}, 台灣`);
}


// =====================================
// 8. Nominatim 地址搜尋
// =====================================

async function searchNominatim(query) {

  // 公開服務至少間隔 1.1 秒
  const remaining = 1100 - (
    Date.now() - lastGeoRequest
  );

  if (remaining > 0) {

    await new Promise(resolve =>
      setTimeout(resolve, remaining)
    );
  }

  lastGeoRequest = Date.now();

  const url = new URL(
    "https://nominatim.openstreetmap.org/search"
  );

  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "5");
  url.searchParams.set("countrycodes", "tw");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "zh-TW");

  let response;

  try {

    response = await fetch(url.toString(), {
      headers: {
        "Accept": "application/json"
      }
    });

  } catch {

    throw new Error(
      "無法連線到 OpenStreetMap，請確認網路連線"
    );
  }

  if (response.status === 429) {

    throw new Error(
      "地址查找服務請求過於頻繁，請稍等一分鐘再試"
    );
  }

  if (!response.ok) {

    throw new Error(
      `地址查找服務錯誤（HTTP ${response.status}）`
    );
  }

  const found = await response.json();

  if (!Array.isArray(found) || found.length === 0) {
    return null;
  }

  // 只接受有效的台灣座標
  const place = found.find(item => {

    const lat = Number(item.lat);
    const lon = Number(item.lon);

    return (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= 21.5 &&
      lat <= 25.5 &&
      lon >= 119 &&
      lon <= 123.5
    );
  });

  if (!place) {
    return null;
  }

  return {
    lat: place.lat,
    lon: place.lon,
    display_name: place.display_name,
    query_used: query,
    accuracy: "geocoded"
  };
}


// =====================================
// 9. 備援座標
// =====================================

function knownAddressFallback(address) {

  const normalized = normalizeAddress(address)
    .replace(/\s+/g, "");

  // 桃園市桃園區復興路99號附近
  // 使用附近參考座標，不代表公司建物精確位置

  if (
    normalized.includes("桃園市桃園區") &&
    /復興路99號/.test(normalized)
  ) {

    return {

      lat: 24.990741,

      lon: 121.313806,

      display_name:
        "桃園市桃園區復興路99號附近（復興中正路口參考位置）",

      source:
        "復興路99號附近參考座標",

      accuracy:
        "approximate"
    };
  }

  return null;
}


// =====================================
// 10. 地址轉換成經緯度
// =====================================

async function lookupAddress(address) {
  await overviewReady;
  const matched = overviewAddresses.get(address);
  if (matched) return matched;

  // 先查快取
  const cached = cachedGeocode(address);

  if (cached) {
    return cached;
  }

  // 建立不同的地址搜尋方式
  const queries = buildAddressQueries(address);

  // 依序搜尋 Nominatim
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    const place = await searchNominatim(query);

    if (place) {
      if (/號/.test(address) && !/號/.test(query)) {
        place.accuracy = "approximate";
        place.source = "OpenStreetMap 路段／行政區參考座標";
      }
      saveGeocode(address, place);
      return place;
    }
  }

  // Nominatim 找不到時才使用備援
  const fallback = knownAddressFallback(address);

  if (fallback) {

    // 不儲存備援座標，避免未來無法取得更精確座標

    return fallback;
  }

  throw new Error(
    "OpenStreetMap 未回傳此門牌的可用座標"
  );
}


// =====================================
// 11. 顯示公司裁罰紀錄
// =====================================

function renderRecord(record) {

  const card = document.createElement("article");
  card.className = "result-card";

  const title = document.createElement("h3");

  title.textContent =
    record.employer_name || "未提供名稱";

  card.append(title);
  if (record.business_name || record.employer_name) card.append(recordCompanyLink(record));

  addInfo(
    card,
    "處分日期",
    asDate(record.decision_on)
  );

  addInfo(
    card,
    "違反法條",
    record.violated_law || "未提供"
  );

  addInfo(
    card,
    "罰鍰金額",
    fineText(record.fine_amount)
  );

  const matchMessage = document.createElement("div");

  matchMessage.className = "match-info";

  if (
    record.match_status === "candidate" &&
    record.business_address
  ) {

    matchMessage.classList.add("ok");

    matchMessage.textContent =
      `找到同名候選營業登記地址：${record.business_address}（尚未確認是同一雇主）`;

    card.append(matchMessage);

    const locateButton = document.createElement("button");

    locateButton.type = "button";
    locateButton.className = "locate-btn";
    locateButton.textContent = "在地圖定位候選地址";

    const message = document.createElement("p");

    message.className = "locate-msg";

    card.append(locateButton, message);

    locateButton.addEventListener(
      "click",
      async () => {

        if (geoBusy) {

          message.textContent =
            "另一筆地址正在定位，請稍後再試。";

          return;
        }

        geoBusy = true;

        locateButton.disabled = true;

        message.textContent =
          "正在搜尋地址並轉換成座標…";

        const searchAtClick = currentRequestId;

        try {

          const location = await lookupAddress(
            record.business_address
          );

          if (searchAtClick !== currentRequestId) {
            return;
          }

          showMarker(record, location);

          if (location.accuracy === "approximate") {

            message.textContent =
              "已顯示附近參考位置（非公司門牌精確座標），請人工核對。";

          } else {

            message.textContent =
              "已完成地址定位，請核對地圖位置與實際地址是否一致。";
          }

        } catch (error) {

          if (searchAtClick === currentRequestId) {

            message.textContent =
              `定位失敗：${error.message}。`;

            const mapSearch = document.createElement("a");
            const url = new URL("https://www.google.com/maps/search/");
            url.searchParams.set("api", "1");
            url.searchParams.set("query", buildAddressQueries(record.business_address).at(-1));
            mapSearch.href = url.toString();
            mapSearch.target = "_blank";
            mapSearch.rel = "noopener noreferrer";
            mapSearch.textContent = "用 Google 地圖核對候選地址";
            message.append(" ", mapSearch);
          }

        } finally {

          locateButton.disabled = false;
          geoBusy = false;
        }
      }
    );

  } else {

    matchMessage.textContent =
      record.match_status === "ambiguous"
        ? "同名營業登記不只一筆，需人工確認；暫不顯示地圖位置。"
        : record.match_status === "candidate"
          ? "找到同名登記資料，但沒有可用的地址。"
          : "尚無可確認的同名營登資料；仍可查看裁罰內容。";

    card.append(matchMessage);
  }

  return card;
}


// =====================================
// 12. 公司搜尋 API
// =====================================

form.addEventListener("submit", async event => {

  event.preventDefault();

  const keyword = keywordInput.value.trim();

  if (!keyword) {
    return;
  }

  const thisRequest = ++currentRequestId;

  resultsContainer.replaceChildren();

  clearMap();

  setStatus("正在查詢 PostgreSQL 裁罰紀錄…");

  searchButton.disabled = true;

  try {

    const response = await fetch(
      `/api/penalties?q=${encodeURIComponent(keyword)}`
    );

    const body = await response.json();

    if (!response.ok) {

      throw new Error(
        body.error || `API 錯誤 ${response.status}`
      );
    }

    if (thisRequest !== currentRequestId) {
      return;
    }

    const records = Array.isArray(body.records)
      ? body.records
      : [];

    if (!records.length) {

      setStatus(
        "查無裁罰紀錄；你可以嘗試公司名稱中的關鍵字。"
      );

      return;
    }

    records.forEach(item => {

      resultsContainer.append(
        renderRecord(item)
      );
    });

    setStatus(
      `找到 ${records.length} 筆結果（最多顯示 20 筆）；可點選具候選地址的紀錄定位。`
    );

  } catch (error) {

    if (thisRequest !== currentRequestId) {
      return;
    }

    setStatus(
      `查詢失敗：${error.message}。請確認 C++ 後端及 PostgreSQL 已啟動。`,
      true
    );

  } finally {

    if (thisRequest === currentRequestId) {

      searchButton.disabled = false;
    }
  }
});


// =====================================
// 13. 地圖回到台灣全景
// =====================================

document.getElementById("reset-map").addEventListener(
  "click",
  () => {

    map.fitBounds(taiwanBounds, { padding: [16, 16], maxZoom: 8 });
    overviewLayer.addTo(map);
    renderOverview();

  }
);

const initialKeyword = mapParams.get("q")?.trim();
if (initialKeyword && initialKeyword.length <= keywordInput.maxLength) {
  keywordInput.value = initialKeyword;
  form.requestSubmit();
}

function normalizeQueryCompany(value) {
return String(value || "").replace(/\s*[(（][^()（）]*[)）]\s*$/g, "").replace(/\s+/g, "").trim();
}

async function focusCompanyByQuery(rawQuery, directAddress) {
const directAddr = String(directAddress || "").trim();
if (directAddr) {
try {
  if (coverage) {
    coverage.hidden = false;
    coverage.textContent = "正在依地址定位：" + directAddr;
  }
  const geocode = await lookupAddress(directAddr);
  regionMode = false;
  if (regionButton) {
    regionButton.setAttribute("aria-pressed", "false");
    regionButton.textContent = "全台縣市統計";
  }
  showMarker({ business_name: String(rawQuery || "").trim(), business_address: directAddr }, geocode);
  if (coverage) {
    coverage.textContent = "已定位到地址：" + directAddr;
  }
  return true;
} catch (err) {
  if (coverage) {
    coverage.textContent = "無法定位地址「" + directAddr + "」：" + (err && err.message ? err.message : "查無座標");
  }
}
}
const rawTrim = String(rawQuery || "").trim();
const cleanQuery = normalizeQueryCompany(rawTrim);
if (!cleanQuery) return false;

if (Array.isArray(overviewLocations) && overviewLocations.length > 0) {
for (const location of overviewLocations) {
  const [lat, lon, employers] = location;
  if (!Array.isArray(employers)) continue;
  const matched = employers.some(([name]) => {
    const n1 = String(name || "").replace(/\s+/g, "").trim();
    const n2 = normalizeQueryCompany(name);
    return n1 === cleanQuery || n2 === cleanQuery || n1.includes(cleanQuery) || n2.includes(cleanQuery);
  });
  if (matched && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))) {
    regionMode = false;
    if (regionButton) {
      regionButton.setAttribute("aria-pressed", "false");
      regionButton.textContent = "全台縣市統計";
    }
    map.setView([Number(lat), Number(lon)], companyPointZoom);
    renderOverview();
    return true;
  }
}
}

try {
if (coverage) {
  coverage.hidden = false;
  coverage.textContent = "正在依「" + rawTrim + "」查詢公司地址並定位地圖…";
}
const response = await fetch("/api/penalties?q=" + encodeURIComponent(cleanQuery));
if (!response.ok) throw new Error("API status " + response.status);
const payload = await response.json();
const rows = Array.isArray(payload) ? payload : (payload.records || payload.data || []);
const matchedRecord = rows.find(item => {
  const addr = String(item.business_address || "").trim();
  if (!addr) return false;
  const n1 = String(item.business_name || item.employer_name || "").replace(/\s+/g, "").trim();
  const n2 = normalizeQueryCompany(item.business_name || item.employer_name || "");
  return n1 === cleanQuery || n2 === cleanQuery || n1.includes(cleanQuery) || n2.includes(cleanQuery);
}) || rows.find(item => String(item.business_address || "").trim());

if (!matchedRecord || !String(matchedRecord.business_address || "").trim()) {
  if (coverage) {
    coverage.textContent = "查無「" + rawTrim + "」的登記地址，無法定位地圖。";
  }
  return false;
}

const address = String(matchedRecord.business_address).trim();
const geocode = await lookupAddress(address);
regionMode = false;
if (regionButton) {
  regionButton.setAttribute("aria-pressed", "false");
  regionButton.textContent = "全台縣市統計";
}
showMarker(matchedRecord, geocode);
if (coverage) {
  coverage.textContent = "已依登記地址定位「" + (matchedRecord.business_name || matchedRecord.employer_name || rawTrim) + "」：" + address;
}
return true;
} catch (err) {
if (coverage) {
  coverage.textContent = "無法定位「" + rawTrim + "」：" + (err && err.message ? err.message : "地址查詢失敗");
}
return false;
}
}
