import { useEffect, useRef } from "react";
import { vars } from "nativewind";
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThemeConsumer } from "../styles/themes/theme-provider";
import type { Theme } from "../styles/themes/colors";

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;

  onDismiss?: () => void;

  nativeSheet?: boolean;
  maxHeightRatio?: number;
  children: React.ReactNode;
}

const DISMISS_DISTANCE = 100;
const DISMISS_VELOCITY = 0.6;

export function BottomSheet({
  open,
  onClose,
  onDismiss,
  nativeSheet,
  maxHeightRatio = 0.9,
  children,
}: BottomSheetProps) {
  return (
    <ThemeConsumer>
      {(context) => (
        <ThemedBottomSheet
          open={open}
          onClose={onClose}
          onDismiss={onDismiss}
          nativeSheet={nativeSheet}
          maxHeightRatio={maxHeightRatio}
          theme={context?.theme}
        >
          {children}
        </ThemedBottomSheet>
      )}
    </ThemeConsumer>
  );
}

function ThemedBottomSheet({
  open,
  onClose,
  onDismiss,
  nativeSheet = false,
  maxHeightRatio = 0.9,
  children,
  theme,
}: BottomSheetProps & { theme?: Theme }) {
  const insets = useSafeAreaInsets();
  const useNativeSheet = nativeSheet && Platform.OS === "ios";
  const maxHeight = `${Math.round(maxHeightRatio * 100)}%` as const;
  const translateY = useRef(new Animated.Value(0)).current;
  const themeStyle = theme ? vars(theme.nativeVars) : undefined;
  const keyboardBehavior: "height" | "padding" | undefined =
    Platform.OS === "ios"
      ? "padding"
      : Platform.OS === "android"
        ? "height"
        : undefined;

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (open) translateY.setValue(0);
  }, [open, translateY]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderMove: (_, g) => {
        if (g.dy > 0) translateY.setValue(g.dy);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > DISMISS_DISTANCE || g.vy > DISMISS_VELOCITY) {
          Animated.timing(translateY, {
            toValue: 800,
            duration: 200,
            useNativeDriver: true,
          }).start(() => {
            translateY.setValue(0);
            onCloseRef.current();
          });
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: true,
          }).start();
        }
      },
    }),
  ).current;

  return (
    <Modal
      visible={open}
      transparent={!useNativeSheet}
      presentationStyle={useNativeSheet ? "pageSheet" : undefined}
      allowSwipeDismissal={useNativeSheet}
      backdropColor={theme?.colors.background}
      animationType="slide"
      onRequestClose={onClose}
      onDismiss={onDismiss}
      statusBarTranslucent
    >
      <KeyboardAvoidingView behavior={keyboardBehavior} style={styles.root}>
        <View style={[styles.root, themeStyle]}>
          {!useNativeSheet && (
            <Pressable
              onPress={onClose}
              className="absolute inset-0 bg-overlay"
              style={[
                styles.backdrop,
                theme ? { backgroundColor: theme.colors.overlay } : undefined,
              ]}
            />
          )}
          <Animated.View
            style={[
              useNativeSheet ? styles.root : styles.sheet,
              {
                paddingBottom: insets.bottom,
                backgroundColor: theme?.colors.background,
              },
              !useNativeSheet && {
                maxHeight,
                borderTopColor: theme?.colors.border,
                transform: [{ translateY }],
              },
            ]}
            className={
              useNativeSheet
                ? "bg-background overflow-hidden"
                : "bg-background rounded-t-2xl border-t border-border overflow-hidden"
            }
          >
            <View
              {...(useNativeSheet ? undefined : panResponder.panHandlers)}
              className="items-center pt-2 pb-2"
            >
              <View className="w-10 h-1 rounded-full bg-muted-foreground/30" />
            </View>
            {children}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
});
