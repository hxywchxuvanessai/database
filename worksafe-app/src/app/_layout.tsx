import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { C, FONT_CSS } from '../../constants/theme';

export default function RootLayout() {
  // 網頁版載入海報字體，並把整頁底色設成海報米白
  useEffect(() => {
    if (Platform.OS !== 'web' || document.getElementById('poster-fonts')) return;
    const link = document.createElement('link');
    link.id = 'poster-fonts';
    link.rel = 'stylesheet';
    link.href = FONT_CSS;
    document.head.appendChild(link);
    document.body.style.backgroundColor = C.paper;
  }, []);
  return (
    <Stack
      screenOptions={{
        headerShown: false, // 隱藏上方預設標題列與底部分頁列
        animation: 'fade',  // 換頁時使用柔和淡入淡出效果
        contentStyle: { backgroundColor: C.paper },
      }}
    />
  );
}
