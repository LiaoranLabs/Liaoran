import { ActivityIndicator, StyleSheet, View } from "react-native";

// Full-screen spinner shown while the lazy runtime shell loads and while the
// offline snapshot hydrates. Sits above the auth-gate overlay (zIndex 1).
export function RuntimeLoadingOverlay() {
  return (
    <View
      className="items-center justify-center bg-background"
      style={styles.overlay}
    >
      <ActivityIndicator />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2,
  },
});
