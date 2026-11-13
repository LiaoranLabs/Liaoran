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
import { Icon as UiIcon } from "./ui/icon";
import { useI18n } from "../lib/i18n";

function defaultPhotoName(asset: ImagePicker.ImagePickerAsset): string {
  if (asset.fileName) return asset.fileName;

  const ext = asset.uri.split(".").pop()?.toLowerCase() ?? "jpg";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return asset.type === "video"
    ? `clip-${stamp}.${ext}`
    : `photo-${stamp}.${ext}`;
}

function imageAssetToUpload(asset: ImagePicker.ImagePickerAsset): UploadAsset {
  return {
    uri: asset.uri,
    name: defaultPhotoName(asset),
    file: asset.file,

    mimeType:
      asset.mimeType ?? (asset.type === "video" ? "video/mp4" : "image/jpeg"),
  };
}

async function pickDocuments(): Promise<UploadAsset[]> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
    base64: false,
  });
  if (result.canceled) return [];
  return result.assets.map((a) => ({
    uri: a.uri,
    name: a.name || "file",
    mimeType: a.mimeType,
    file: a.file,
  }));
}

async function pickFromLibrary(): Promise<UploadAsset[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    quality: 0.9,
  });
  if (result.canceled) return [];
  return result.assets.map(imageAssetToUpload);
}

async function takePhoto(
  deniedTitle: string,
  deniedMessage: string,
): Promise<UploadAsset[]> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) {
    Alert.alert(deniedTitle, deniedMessage);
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

  pending?: boolean;

  showSpinner?: boolean;

  iconOnly?: boolean;

  inlineLabel?: string;
}

export function AttachmentPickerButton({
  onAssetsPicked,
  pending,
  showSpinner,
  iconOnly,
  inlineLabel,
}: AttachmentPickerButtonProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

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

    if (Platform.OS !== "ios") {
      setTimeout(runPending, 0);
    }
  }

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        disabled={!!pending}
        hitSlop={6}
        accessibilityLabel={inlineLabel ?? t("attachment.attach")}
        className={
          inlineLabel
            ? "flex-row items-center gap-1 active:opacity-70"
            : iconOnly
              ? "size-9 items-center justify-center rounded-md active:opacity-70"
              : "min-h-9 flex-row items-center gap-1.5 rounded-md border border-border bg-transparent px-3 py-1.5 active:opacity-70"
        }
        style={{ opacity: pending ? 0.5 : 1 }}
      >
        {showSpinner && pending ? (
          <ActivityIndicator size="small" />
        ) : (
          <UiIcon
            as={Paperclip}
            className="text-muted-foreground"
            size={inlineLabel ? 16 : iconOnly ? 22 : 18}
          />
        )}
        {inlineLabel ? (
          <Text className="text-muted-foreground text-sm">{inlineLabel}</Text>
        ) : (
          !iconOnly && (
            <Text className="text-muted-foreground text-sm">
              {t("attachment.attach")}
            </Text>
          )
        )}
      </Pressable>

      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        onDismiss={runPending}
      >
        <View className="py-2">
          <PickerRow
            icon={Camera}
            label={t("attachment.camera")}
            onPress={() =>
              handle(() =>
                takePhoto(
                  t("attachment.cameraDenied"),
                  t("attachment.cameraSettings"),
                ),
              )
            }
          />
          <PickerRow
            icon={ImagePlus}
            label={t("attachment.photos")}
            onPress={() => handle(pickFromLibrary)}
          />
          <PickerRow
            icon={Upload}
            label={t("attachment.files")}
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

function PickerRow({ icon, label, onPress }: PickerRowProps) {
  return (
    <Pressable
      onPress={() => void onPress()}
      className="flex-row items-center gap-3 px-5 py-4 active:bg-muted"
    >
      <UiIcon as={icon} className="text-neutral-foreground" size={20} />
      <Text className="text-foreground text-base">{label}</Text>
    </Pressable>
  );
}
