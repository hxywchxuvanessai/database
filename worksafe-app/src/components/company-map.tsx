import { router } from 'expo-router';
import { Linking, Text, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';

// height 只在網頁版使用，手機版依螢幕高度自動計算
export default function CompanyMap({ url }: { url: string; height?: string }) {
  const { height } = useWindowDimensions();
  const origin = new URL(url).origin;

  const openCompany = (destination: string) => {
    if (!/^https?:\/\//i.test(destination)) return false;
    const target = new URL(destination);
    if (target.origin !== origin || target.pathname !== '/company') return false;
    const name = target.searchParams.get('name');
    if (name) router.push({ pathname: '/company', params: { name } });
    return true;
  };

  return (
    <WebView<Record<never, never>>
      key={url}
      accessibilityLabel="裁罰紀錄與登記地址地圖"
      source={{ uri: url }}
      geolocationEnabled
      onShouldStartLoadWithRequest={request => !openCompany(request.url)}
      onOpenWindow={({ nativeEvent }) => {
        if (!openCompany(nativeEvent.targetUrl) && /^https?:\/\//i.test(nativeEvent.targetUrl)) {
          void Linking.openURL(nativeEvent.targetUrl);
        }
      }}
      renderError={() => <Text>無法載入地圖。請確認手機和電腦在同一網路，且整合服務可連線。</Text>}
      style={{ height: Math.min(440, Math.max(300, height * 0.46)), flex: 0 }}
    />
  );
}
