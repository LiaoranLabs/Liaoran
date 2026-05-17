import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  /** Cap sheet height as a 0–1 ratio of screen height. Default 0.9. */
  maxHeightRatio?: number;
  children: React.ReactNode;
}

/**
 * Bottom-anchored modal. Built on RN's native `Modal` so it stays
 * out of the gesture-handler tree — IME composition (Chinese pinyin,
 * Japanese kana, etc.) and `KeyboardAvoidingView` both work without
 * the workarounds that come with @gorhom/bottom-sheet.
 *
 * Sheet height auto-fits content up to `maxHeightRatio`. Scrollable
 * consumers (long lists, multi-section filters) should give their
 * ScrollView/FlatList `style={{ flexShrink: 1 }}` so it bounds itself
 * within the cap and scrolls overflow internally.
 */
export function BottomSheet({
  open,
  onClose,
  maxHeightRatio = 0.9,
  children,
}: BottomSheetProps) {
  const insets = useSafeAreaInsets();
  const maxHeight = `${Math.round(maxHeightRatio * 100)}%` as const;
  return (
    <Modal
      visible={open}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <Pressable
          onPress={onClose}
          className="flex-1 bg-black/50 justify-end"
        >
          {/* Inner Pressable absorbs taps so touches inside the sheet
              don't bubble to the backdrop and close it. */}
          <Pressable
            onPress={() => {}}
            style={{ maxHeight, paddingBottom: insets.bottom }}
            className="bg-background rounded-t-2xl border-t border-border overflow-hidden"
          >
            <View className="items-center pt-2 pb-1">
              <View className="w-10 h-1 rounded-full bg-muted-foreground/30" />
            </View>
            {children}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
