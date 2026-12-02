import { USE_NATIVE_DRIVER } from "../lib/animation";
import { useEffect, useRef, useState } from "react";
import { vars } from "nativewind";
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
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
  fullHeight?: boolean;
  maxHeightRatio?: number;
  avoidKeyboard?: boolean;
  children: React.ReactNode;
}

const DISMISS_DISTANCE = 100;
const DISMISS_VELOCITY = 0.6;
const BOTTOM_CONTENT_SPACING = 24;

export function BottomSheet({
  open,
  onClose,
  onDismiss,
  nativeSheet,
  fullHeight,
  maxHeightRatio = 0.9,
  avoidKeyboard,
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
          fullHeight={fullHeight}
          maxHeightRatio={maxHeightRatio}
          avoidKeyboard={avoidKeyboard}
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
  fullHeight = false,
  maxHeightRatio = 0.9,
  avoidKeyboard = true,
  children,
  theme,
}: BottomSheetProps & { theme?: Theme }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const useNativeSheet = nativeSheet && Platform.OS === "ios";
  const maxHeight = `${Math.round(maxHeightRatio * 100)}%` as const;
  const [translateY] = useState(() => new Animated.Value(0));
  const sheetHeightRef = useRef(0);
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

  const [panResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderMove: (_, g) => {
        if (g.dy > 0) translateY.setValue(g.dy);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > DISMISS_DISTANCE || g.vy > DISMISS_VELOCITY) {
          Animated.timing(translateY, {
            toValue: sheetHeightRef.current,
            duration: 200,
            useNativeDriver: USE_NATIVE_DRIVER,
          }).start(() => {
            translateY.setValue(0);
            onCloseRef.current();
          });
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: USE_NATIVE_DRIVER,
          }).start();
        }
      },
    }),
  );

  return (
    <Modal
      visible={open}
      transparent={!useNativeSheet}
      presentationStyle={useNativeSheet ? "pageSheet" : undefined}
      allowSwipeDismissal={useNativeSheet}
      backdropColor={theme?.colors.background}
      animationType="slide"
      supportedOrientations={["portrait", "landscape-left", "landscape-right"]}
      onRequestClose={onClose}
      onDismiss={onDismiss}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={keyboardBehavior}
        enabled={avoidKeyboard}
        style={styles.root}
      >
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
            onLayout={({ nativeEvent }) => {
              sheetHeightRef.current = nativeEvent.layout.height;
            }}
            style={[
              useNativeSheet ? styles.root : styles.sheet,
              {
                paddingBottom:
                  insets.bottom + (fullHeight ? 0 : BOTTOM_CONTENT_SPACING),
                backgroundColor: theme?.colors.background,
              },
              !useNativeSheet && {
                maxHeight,
                ...(fullHeight ? { height: maxHeight } : {}),
                width: Math.min(640, width - insets.left - insets.right),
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
    alignSelf: "center",
    bottom: 0,
  },
});
