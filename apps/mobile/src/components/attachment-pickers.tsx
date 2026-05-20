// Single "Attach" trigger that opens a bottom sheet with Camera /
// Photos / Files options. Used by both the task-detail attachments
// section (upload immediately) and the capture screen (stage locally,
// upload after the task is created). Permissions and asset shape
// normalization live here so each call site just consumes an
// `UploadAsset[]`.
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import {
  Camera,
  ImagePlus,
  Paperclip,
  Upload,
  type LucideIcon,
} from "lucide-react-native";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import type { UploadAsset } from "../lib/use-task-attachments";
import { BottomSheet } from "./bottom-sheet";
import { useThemeColors } from "../styles/themes/use-theme-colors";
import { STATUS_COLORS } from "../styles/themes/colors";

function defaultPhotoName(asset: ImagePicker.ImagePickerAsset): string {
  if (asset.fileName) return asset.fileName;
  // ImagePicker on iOS sometimes drops fileName for camera captures;
  // synthesize one so the server has something readable.
  const ext = asset.uri.split(".").pop()?.toLowerCase() ?? "jpg";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return asset.type === "video" ? `clip-${stamp}.${ext}` : `photo-${stamp}.${ext}`;
}

export function imageAssetToUpload(asset: ImagePicker.ImagePickerAsset): UploadAsset {
  return {
    uri: asset.uri,
    name: defaultPhotoName(asset),
    // ImagePicker provides mimeType on Android always and on iOS when
    // exif decoding ran; fall back to the obvious image/* default.
    mimeType:
      asset.mimeType ??
      (asset.type === "video" ? "video/mp4" : "image/jpeg"),
  };
}

export async function pickDocuments(): Promise<UploadAsset[]> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return result.assets.map((a) => ({
    uri: a.uri,
    name: a.name || "file",
    mimeType: a.mimeType,
  }));
}

export async function pickFromLibrary(): Promise<UploadAsset[]> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    Alert.alert(
      "Photo library access denied",
      "Enable photo access in Settings to attach images.",
    );
    return [];
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    quality: 0.9,
  });
  if (result.canceled) return [];
  return result.assets.map(imageAssetToUpload);
}

export async function takePhoto(): Promise<UploadAsset[]> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) {
    Alert.alert(
      "Camera access denied",
      "Enable camera access in Settings to capture photos.",
    );
    return [];
  }
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    quality: 0.9,
  });
  if (result.canceled) return [];
  return result.assets.map(imageAssetToUpload);
}

export interface AttachmentPickerButtonProps {
  onAssetsPicked: (assets: UploadAsset[]) => void;
  /** Disable + dim the button while an upload is in flight. */
  pending?: boolean;
  /** Render a small spinner next to the button when pending. */
  showSpinner?: boolean;
}

export function AttachmentPickerButton({
  onAssetsPicked,
  pending,
  showSpinner,
}: AttachmentPickerButtonProps) {

  const c = useThemeColors();
  const [open, setOpen] = useState(false);
  // Stash the picker chosen from the sheet so we can run it AFTER the
  // sheet's Modal has fully dismissed. iOS won't present a second
  // native modal (camera / photo / document picker) while another is
  // on screen, so the picker call silently no-ops if we don't wait.
  const pendingRef = useRef<(() => Promise<UploadAsset[]>) | null>(null);

  async function runPending() {
    const fn = pendingRef.current;
    pendingRef.current = null;
    if (!fn) return;
    const assets = await fn();
    if (assets.length > 0) onAssetsPicked(assets);
  }

  function handle(fn: () => Promise<UploadAsset[]>) {
    pendingRef.current = fn;
    setOpen(false);
    // Android's Modal closes synchronously and never fires onDismiss,
    // so launch the picker on the next tick. iOS routes through
    // BottomSheet's onDismiss (forwarded to Modal) which fires once
    // the native VC has fully dismissed.
    if (Platform.OS !== "ios") {
      setTimeout(runPending, 0);
    }
  }

  return (
    <>
      <View className="flex-row items-center gap-1">
        <Pressable
          onPress={() => setOpen(true)}
          disabled={!!pending}
          hitSlop={8}
          accessibilityLabel="Attach"
          className="flex-row items-center gap-1 rounded-md border border-border px-2 py-1 active:opacity-70"
          style={{ opacity: pending ? 0.5 : 1 }}
        >
          <Paperclip color={c.mutedForeground} size={12} />
          <Text className="text-muted-foreground text-xs">Attach</Text>
        </Pressable>
        {showSpinner && pending && (
          <ActivityIndicator color={c.mutedForeground} size="small" />
        )}
      </View>

      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        onDismiss={runPending}
      >
        <View className="py-2">
          <PickerRow
            icon={Camera}
            label="Camera"
            onPress={() => handle(takePhoto)}
          />
          <PickerRow
            icon={ImagePlus}
            label="Photos"
            onPress={() => handle(pickFromLibrary)}
          />
          <PickerRow
            icon={Upload}
            label="Files"
            onPress={() => handle(pickDocuments)}
          />
        </View>
      </BottomSheet>
    </>
  );
}

interface PickerRowProps {
  icon: LucideIcon;
  label: string;
  onPress: () => void | Promise<void>;
}

function PickerRow({ icon: Icon, label, onPress }: PickerRowProps) {
  return (
    <Pressable
      onPress={() => void onPress()}
      className="flex-row items-center gap-3 px-5 py-4 active:bg-muted/20"
    >
      <Icon color={STATUS_COLORS.neutral.fg} size={20} />
      <Text className="text-foreground text-base">{label}</Text>
    </Pressable>
  );
}
