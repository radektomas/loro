import { useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/** The one big mint button of the shows: Home's Continue and the end card's. */
export function PlayButton({
  label,
  detail,
  accessibilityLabel,
  icon = true,
  onPress,
}: {
  label: string;
  /** Quieter, after the label: "3 min left". */
  detail?: string | null;
  accessibilityLabel?: string;
  icon?: boolean;
  onPress: () => void;
}) {
  const press = useRef(new Animated.Value(0)).current;
  const to = (toValue: number) =>
    Animated.spring(press, { toValue, speed: 40, bounciness: toValue ? 0 : 8, useNativeDriver: true }).start();
  return (
    <Animated.View
      style={[
        styles.lift,
        { transform: [{ scale: press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.965] }) }] },
      ]}
    >
      <Pressable
        onPress={onPress}
        onPressIn={() => to(1)}
        onPressOut={() => to(0)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        style={styles.button}
      >
        {icon && <PlayGlyph size={18} color={INK} />}
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        {detail ? (
          <>
            <View style={styles.dot} />
            <Text style={styles.detail} numberOfLines={1}>
              {detail}
            </Text>
          </>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/** A play mark with soft corners; the text ▶ turns into an emoji on some phones. */
export function PlayGlyph({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 18 18">
      <Path
        d="M5 3.6v10.8L14.2 9z"
        fill={color}
        stroke={color}
        strokeWidth={2.4}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </Svg>
  );
}

const INK = '#06130d';
const styles = StyleSheet.create({
  lift: {
    borderRadius: 18,
    shadowColor: '#5ee6a8',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 20,
  },
  button: {
    alignItems: 'center',
    backgroundColor: '#5ee6a8',
    borderRadius: 18,
    flexDirection: 'row',
    gap: 9,
    justifyContent: 'center',
    minHeight: 56,
    paddingHorizontal: 18,
  },
  label: { color: INK, flexShrink: 1, fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  dot: { backgroundColor: 'rgba(6,19,13,0.4)', borderRadius: 2, height: 4, width: 4 },
  detail: { color: 'rgba(6,19,13,0.72)', fontSize: 15, fontWeight: '700' },
});
