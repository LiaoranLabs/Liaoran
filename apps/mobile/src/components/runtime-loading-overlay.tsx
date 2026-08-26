import { ActivityIndicator, StyleSheet, View } from "react-native";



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
