import { useEffect, useRef } from "react";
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

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  /** Fires once the modal has been fully dismissed at the native
   *  layer. iOS only — Android dismisses synchronously and never
   *  fires this. Callers use it to safely present another native
   *  modal (camera, image picker, etc.) afterward. */
  onDismiss?: () => void;
  /** Cap sheet height as a 0–1 ratio of screen height. Default 0.9. */
  maxHeightRatio?: number;
  children: React.ReactNode;
}

const DISMISS_DISTANCE = 100;
const DISMISS_VELOCITY = 0.6;

/**
 * Bottom-anchored modal. Built on RN's native `Modal` so it stays
 * out of the gesture-handler tree — IME composition (Chinese pinyin,
 * Japanese kana, etc.) and `KeyboardAvoidingView` both work without
 * the workarounds that come with @gorhom/bottom-sheet.
 *
 * Layout uses absolute positioning so the backdrop Pressable and the
 * sheet are siblings (not nested). This lets the drag-handle's
 * PanResponder claim its touches without competing with a parent
 * Pressable's responder claim — swipe-down to dismiss works reliably.
 *
 * Sheet height auto-fits content up to `maxHeightRatio`. Scrollable
 * consumers should give their ScrollView/FlatList `flexShrink: 1` so
 * it bounds itself within the cap and scrolls overflow internally.
 */
export function BottomSheet({
  open,
  onClose,
  onDismiss,
  maxHeightRatio = 0.9,
  children,
}: BottomSheetProps) {
  const insets = useSafeAreaInsets();
  const maxHeight = `${Math.round(maxHeightRatio * 100)}%` as const;
  const translateY = useRef(new Animated.Value(0)).current;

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
      transparent
      animationType="slide"
      onRequestClose={onClose}
      onDismiss={onDismiss}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <View style={{ flex: 1 }}>
          {/* Backdrop sibling — covers screen, dismisses on tap. */}
          <Pressable
            onPress={onClose}
            style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.5)" }]}
          />
          {/* Sheet is absolute-positioned at the bottom so it sits
              over the backdrop without nesting Pressables. */}
          <Animated.View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              maxHeight,
              paddingBottom: insets.bottom,
              transform: [{ translateY }],
            }}
            className="bg-background rounded-t-2xl border-t border-border overflow-hidden"
          >
            <View
              {...panResponder.panHandlers}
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
