export default function CompanyMap({ url, height = 'calc(100dvh - 108px)' }: { url: string; height?: string }) {
  return (
    <iframe
        title="裁罰紀錄與登記地址地圖"
        src={url}
        allow="geolocation"
      style={{ width: '100%', height, minHeight: 430, border: 0, display: 'block' }}
    />
  );
}
