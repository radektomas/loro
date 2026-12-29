import { useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';

/** A YouTube picture that fades in when it arrives. Give it the EPISODE's id:
    an episode can play out of a compilation, whose picture is not its own. */
export function Art({ episodeId, size, blur }: {
  episodeId: string;
  size: 'hq720' | 'sddefault';
  blur?: number;
}) {
  const shown = useRef(new Animated.Value(0)).current;
  const [missing, setMissing] = useState(false);
  return (
    <Animated.Image
      source={{ uri: `https://i.ytimg.com/vi/${episodeId}/${missing ? 'hqdefault' : size}.jpg` }}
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
