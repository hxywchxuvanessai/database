export const MAP_FRAME_ID = 'worksafe-map-frame';

export default function CompanyMap({ url, height = 'calc(100dvh - 108px)' }: { url: string; height?: string; fill?: boolean; focus?: { name: string; nonce: number } | null }) {
  return (
    <iframe
        id={MAP_FRAME_ID}
        title="裁罰紀錄與登記地址地圖"
        src={url}
        allow="geolocation"
      style={{ width: '100%', height, minHeight: 430, border: 0, display: 'block' }}
    />
  );
}
