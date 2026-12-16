import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { C } from '../../constants/theme';
import { getInvestigator, SPRITES, type Gender } from './investigator';

const SPRITE_W = 40;
const SPRITE_H = 50;
const SPEED = 60; // 每秒跑幾個像素

// 上方列的小跑道：首頁選的調查員在這裡左右跑來跑去，點她可以回首頁換人
export default function InvestigatorRunner({ width = 220 }: { width?: number }) {
  const [gender, setGender] = useState<Gender>(getInvestigator);
  const [frame, setFrame] = useState<0 | 1>(0);
  const [laneWidth, setLaneWidth] = useState(0);
  const reduceMotion = useReducedMotion();
  // phase 從 0 跑到 2：0→1 往右、1→2 往左，一直循環
  const phase = useSharedValue(0);

  // 從首頁換完調查員回來時，重新讀一次
  useFocusEffect(useCallback(() => { setGender(getInvestigator()); }, []));

  // 跑步的兩個動作影格
  useEffect(() => {
    if (reduceMotion) return;
    const timer = setInterval(() => setFrame(f => (f === 0 ? 1 : 0)), 160);
    return () => clearInterval(timer);
  }, [reduceMotion]);

  const travel = Math.max(0, laneWidth - SPRITE_W);
  useEffect(() => {
    if (reduceMotion || travel <= 0) return;
    phase.value = 0;
    phase.value = withRepeat(withTiming(2, { duration: (travel * 2 * 1000) / SPEED, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(phase);
  }, [travel, reduceMotion, phase]);

  const runStyle = useAnimatedStyle(() => {
    const p = phase.value;
    const goingRight = p <= 1;
    const x = (goingRight ? p : 2 - p) * travel;
    // 跑步時上下小跳動
    const hop = Math.abs(Math.sin(p * Math.PI * (travel / 24))) * -4;
    return { transform: [{ translateX: x }, { translateY: hop }, { scaleX: goingRight ? 1 : -1 }] };
  });

  return (
    <Pressable
      accessibilityRole='link'
      accessibilityLabel='目前的調查員，點擊回首頁更換'
      onPress={() => router.push('/character')}
      style={StyleSheet.flatten([styles.lane, { width }])}
      onLayout={(e: LayoutChangeEvent) => setLaneWidth(e.nativeEvent.layout.width)}
    >
        <View style={styles.track} />
        <Animated.View style={[styles.runner, reduceMotion ? { left: travel / 2 } : runStyle]}>
          <Image source={SPRITES[gender][frame]} style={styles.sprite} resizeMode='contain' />
        </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  lane: { height: 56, justifyContent: 'flex-end', position: 'relative', flexShrink: 1, minWidth: 120 },
  // 跑道：海報風格的虛線
  track: { position: 'absolute', left: 0, right: 0, bottom: 2, borderBottomWidth: 2, borderStyle: 'dashed', borderColor: C.line },
  runner: { position: 'absolute', left: 0, bottom: 3, width: SPRITE_W, height: SPRITE_H },
  sprite: { width: SPRITE_W, height: SPRITE_H },
});
