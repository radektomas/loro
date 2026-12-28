import { useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';

/** A YouTube picture that fades in when it arrives. */
export function Art({ youtubeId, size, blur }: {
  youtubeId: string;
  size: 'hq720' | 'sddefault';
  blur?: number;
}) {
  const shown = useRef(new Animated.Value(0)).current;
  const [missing, setMissing] = useState(false);
  return (
    <Animated.Image
      source={{ uri: `https://i.ytimg.com/vi/${youtubeId}/${missing ? 'hqdefault' : size}.jpg` }}
      onLoad={() => Animated.timing(shown, { toValue: 1, duration: 260, useNativeDriver: true }).start()}
      onError={() => setMissing(true)}
      resizeMode="cover"
      blurRadius={blur}
      style={[styles.art, { opacity: shown }]}
    />
  );
}

const styles = StyleSheet.create({
  art: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
});
