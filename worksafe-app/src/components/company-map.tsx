import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Linking, Text, useWindowDimensions } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { getInvestigator } from './investigator';

// 手機的地圖網頁不是 https，WebView 不給網頁取得位置。
// 這段程式在地圖網頁載入前先換掉 navigator.geolocation：網頁要位置時通知 App，
// 由 App 用手機的定位功能（expo-location）取得座標再送回網頁。
const GEO_BRIDGE = `(function () {
  var pending = [];
  window.__wsLocation = function (lat, lng, acc) {
    var list = pending; pending = [];
    list.forEach(function (c) { c.ok({ coords: { latitude: lat, longitude: lng, accuracy: acc }, timestamp: Date.now() }); });
  };
  window.__wsLocationError = function (code) {
    var list = pending; pending = [];
    list.forEach(function (c) { if (c.err) c.err({ code: code || 2, message: 'location unavailable' }); });
  };
  var geo = {
    getCurrentPosition: function (ok, err) {
      pending.push({ ok: ok, err: err });
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ws-location' }));
    },
    watchPosition: function (ok, err) { geo.getCurrentPosition(ok, err); return 0; },
    clearWatch: function () {}
  };
  try { Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true }); } catch (e) {}
  try {
    var perms = navigator.permissions;
    if (perms && perms.query) {
      var original = perms.query.bind(perms);
      perms.query = function (d) { return d && d.name === 'geolocation' ? Promise.resolve({ state: 'prompt' }) : original(d); };
    }
  } catch (e) {}
})(); true;`;

// 等地圖頁的程式（nearby.js）準備好，再請它移到指定公司（含閃爍光圈）
function focusScript(name: string) {
  return `(function wait(n) {
    if (typeof overviewReady === 'undefined' || !document.querySelector('.map-toast')) {
      if (n < 60) setTimeout(function () { wait(n + 1); }, 300);
      return;
    }
    window.postMessage({ type: 'worksafe:focus-company', name: ${JSON.stringify(name)}, investigator: ${JSON.stringify(getInvestigator())} }, window.location.origin);
  })(0); true;`;
}

type Props = {
  url: string;
  height?: string; // 只在網頁版使用
  fill?: boolean; // 手機：填滿整個可用空間
  focus?: { name: string; nonce: number } | null; // 手機：要定位的公司
};

export default function CompanyMap({ url, fill, focus }: Props) {
  const { height } = useWindowDimensions();
  const origin = new URL(url).origin;
  const webview = useRef<WebView>(null);

  useEffect(() => {
    if (focus?.name) webview.current?.injectJavaScript(focusScript(focus.name));
  }, [focus?.name, focus?.nonce]);

  const openCompany = (destination: string) => {
    if (!/^https?:\/\//i.test(destination)) return false;
    const target = new URL(destination);
    if (target.origin !== origin || target.pathname !== '/company') return false;
    const name = target.searchParams.get('name');
    if (name) router.push({ pathname: '/company', params: { name } });
    return true;
  };

  const onMessage = async (event: WebViewMessageEvent) => {
    let data: { type?: string } | null = null;
    try { data = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (data?.type !== 'ws-location') return;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        webview.current?.injectJavaScript('window.__wsLocationError(1); true;');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude, accuracy } = pos.coords;
      webview.current?.injectJavaScript(`window.__wsLocation(${latitude}, ${longitude}, ${accuracy ?? 50}); true;`);
    } catch {
      webview.current?.injectJavaScript('window.__wsLocationError(2); true;');
    }
  };

  return (
    <WebView<Record<never, never>>
      ref={webview}
      key={url}
      accessibilityLabel="裁罰紀錄與登記地址地圖"
      source={{ uri: url }}
      geolocationEnabled
      injectedJavaScriptBeforeContentLoaded={GEO_BRIDGE}
      onMessage={event => void onMessage(event)}
      onLoadEnd={() => { if (focus?.name) webview.current?.injectJavaScript(focusScript(focus.name)); }}
      onShouldStartLoadWithRequest={request => !openCompany(request.url)}
      onOpenWindow={({ nativeEvent }) => {
        if (!openCompany(nativeEvent.targetUrl) && /^https?:\/\//i.test(nativeEvent.targetUrl)) {
          void Linking.openURL(nativeEvent.targetUrl);
        }
      }}
      renderError={() => <Text>無法載入地圖。請確認手機和電腦在同一網路，且整合服務可連線。</Text>}
      style={fill ? { flex: 1 } : { height: Math.min(440, Math.max(300, height * 0.46)), flex: 0 }}
    />
  );
}
