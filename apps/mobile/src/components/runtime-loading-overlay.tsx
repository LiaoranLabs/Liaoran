import { StyleSheet, View } from "react-native";
import { LaunchScreen } from "./launch-screen";

export function RuntimeLoadingOverlay() {
  return (
    <View className="bg-background" style={styles.overlay}>
      <LaunchScreen />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 2,
  },
});
