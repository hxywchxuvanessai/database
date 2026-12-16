// 手機 App：公司頁按「點我看位置」時，記下要定位的公司，回到地圖頁後再交給地圖處理
let pending: string | null = null;

export function setPendingFocus(name: string) {
  pending = name;
}

export function takePendingFocus(): string | null {
  const name = pending;
  pending = null;
  return name;
}
