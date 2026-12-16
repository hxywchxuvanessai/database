import { Platform } from 'react-native';

// 首頁選的調查員（女生／男生），換頁後其他頁面也看得到。
// 網頁版另外存在瀏覽器裡，重新整理後也記得。
export type Gender = 'female' | 'male';

const STORAGE_KEY = 'worksafe.investigator';
let current: Gender | null = null;

export function getInvestigator(): Gender {
  if (current) return current;
  if (Platform.OS === 'web') {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'female' || saved === 'male') current = saved;
    } catch {
      // 瀏覽器不允許存資料時，就用預設值
    }
  }
  return current ?? 'female';
}

export function setInvestigator(gender: Gender) {
  current = gender;
  if (Platform.OS === 'web') {
    try {
      window.localStorage.setItem(STORAGE_KEY, gender);
    } catch {
      // 存不了也沒關係，這次開著的期間仍會記得
    }
  }
}

export const SPRITES = {
  female: [require('../../assets/pixel/girl_1.png'), require('../../assets/pixel/girl_2.png')],
  male: [require('../../assets/pixel/boy_1.png'), require('../../assets/pixel/boy_2.png')],
} as const;
