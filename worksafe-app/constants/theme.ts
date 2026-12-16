import { Platform, type TextStyle, type ViewStyle } from 'react-native';

// 與專題海報相同的色號：米白底、靛藍主色、淺薰衣草網點、灰紫虛線
export const C = {
  paper: '#F5F4EF',
  ink: '#494A73',
  inkDark: '#33344F',
  dot: '#C9C9D8',
  line: '#A9AAC0',
} as const;

// 避雷指數專用：PANTONE 18-1438 Marsala 的深淺（高＝深、中＝中、低＝淺）
export const R = {
  deep: '#955251',   // Marsala 原色
  mid: '#CFA3A2',
  light: '#EEDDDC',
  text: '#5A2F2E',   // 淺底上的文字，用更深的 Marsala 確保看得清楚
} as const;

// 海報字體：內文 Noto Sans TC、標題 Chiron GoRound TC、英數標籤 Space Mono。
// 只在網頁版指定，手機 App 沿用系統字體。
const web = (family: string) => (Platform.OS === 'web' ? family : undefined);
export const F = {
  body: web("'Noto Sans TC', sans-serif"),
  round: web("'Chiron GoRound TC', 'Noto Sans TC', sans-serif"),
  mono: web("'Space Mono', 'Noto Sans TC', monospace"),
  display: web("'Bagel Fat One', 'Chiron GoRound TC', sans-serif"),
};

export const FONT_CSS =
  'https://fonts.googleapis.com/css2?family=Bagel+Fat+One&family=Chiron+GoRound+TC:wght@900&family=Noto+Sans+TC:wght@400;500;700;900&family=Space+Mono:wght@400;700&display=swap';

// 避雷指數分級：用 Marsala 紅的深淺區分，待計分用虛線外框
export type RiskKey = 'high' | 'medium' | 'low' | 'unknown';
export function riskKey(level?: string | null): RiskKey {
  if (level === '高') return 'high';
  if (level === '中') return 'medium';
  if (level === '低') return 'low';
  return 'unknown';
}
export const riskBadge: Record<RiskKey, { box: ViewStyle; text: TextStyle }> = {
  high: { box: { backgroundColor: R.deep, borderColor: R.deep }, text: { color: C.paper } },
  medium: { box: { backgroundColor: R.mid, borderColor: R.deep }, text: { color: R.text } },
  low: { box: { backgroundColor: R.light, borderColor: R.deep }, text: { color: R.text } },
  unknown: { box: { backgroundColor: C.paper, borderColor: C.line, borderStyle: 'dashed' }, text: { color: C.ink } },
};
// 分數條的填色
export const riskFill: Record<RiskKey, string> = { high: R.deep, medium: R.mid, low: R.light, unknown: C.line };
