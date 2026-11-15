import {
  USER_DISPLAY_NAME_MAX_LENGTH,
  validateUserDisplayName,
} from "@liaoran/shared";
import { useMutation } from "@tanstack/react-query";
import { Pencil, UserRound } from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { useI18n } from "../lib/i18n";
import { updateOwnDisplayName } from "../lib/user-profile";
import { getSpaceSnapshot, useSpaceSnapshot } from "../stores/space-store";
import { BottomSheet } from "./bottom-sheet";
import { Icon } from "./ui/icon";

interface NameAccount {
  id: string;
  name: string | null;
}

export function AccountNameRow({ account }: { account: NameAccount | null }) {
  const { t } = useI18n();
  const { userId } = useSpaceSnapshot();
  const [open, setOpen] = useState(false);
  const editable = !!account && account.id === userId;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("profile.editName")}
        accessibilityState={{ disabled: !editable }}
        disabled={!editable}
        onPress={() => setOpen(true)}
        className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-muted"
      >
        <Icon as={UserRound} size={18} className="text-muted-foreground" />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-muted-foreground text-xs">
            {t("auth.name")}
          </Text>
          <Text className="text-foreground text-base" numberOfLines={2}>
            {account?.name ?? "—"}
          </Text>
        </View>
        <Icon as={Pencil} size={16} className="text-muted-foreground" />
      </Pressable>
      {open && editable && account ? (
        <NameEditor
          key={account.id}
          account={account}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function NameEditor({
  account,
  onClose,
}: {
  account: NameAccount;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(account.name ?? "");
  const validation = validateUserDisplayName(draft);
  const mutation = useMutation({
    mutationFn: (name: string) => {
      const actorUserId = getSpaceSnapshot().userId;
      if (actorUserId !== account.id)
        throw new Error("The signed-in account has changed");
      return updateOwnDisplayName(name, actorUserId);
    },
  });
  const invalid = validation.error !== null;
  const unchanged = validation.name === (account.name ?? "").trim();
  const disabled = mutation.isPending || invalid || unchanged;
  const close = () => {
    if (!mutation.isPending) onClose();
  };
  const save = () => {
    if (!disabled && validation.name)
      mutation.mutate(validation.name, { onSuccess: onClose });
  };
  return (
    <BottomSheet open onClose={close} maxHeightRatio={0.75}>
      <View className="gap-4 p-4 pb-6">
        <Text
          accessibilityRole="header"
          className="text-foreground text-lg font-semibold"
        >
          {t("profile.editName")}
        </Text>
        <TextInput
          accessibilityLabel={t("auth.name")}
          autoFocus
          maxLength={USER_DISPLAY_NAME_MAX_LENGTH}
          value={draft}
          onChangeText={(value) => {
            setDraft(value);
            mutation.reset();
          }}
          editable={!mutation.isPending}
          placeholder={t("profile.namePlaceholder")}
          autoCapitalize="words"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={save}
          className="min-h-12 rounded-lg border border-border px-3 text-foreground text-base"
        />
        <Text className="text-muted-foreground text-sm">
          {t("profile.nameHelp")}
        </Text>
        {validation.error && draft !== (account.name ?? "") ? (
          <Text
            accessibilityLiveRegion="polite"
            className="text-destructive text-sm"
          >
            {t(validation.error)}
          </Text>
        ) : null}
        {mutation.isError ? (
          <Text
            accessibilityLiveRegion="polite"
            className="text-destructive text-sm"
          >
            {t("profile.nameSaveFailed")}
          </Text>
        ) : null}
        <View className="flex-row justify-end gap-3">
          <Pressable
            accessibilityRole="button"
            disabled={mutation.isPending}
            accessibilityState={{ disabled: mutation.isPending }}
            onPress={close}
            className="min-h-11 justify-center rounded-lg border border-border px-4 active:bg-muted disabled:opacity-50"
          >
            <Text className="text-foreground font-medium">
              {t("common.cancel")}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            accessibilityState={{ disabled, busy: mutation.isPending }}
            onPress={save}
            className="min-h-11 flex-row items-center justify-center gap-2 rounded-lg bg-primary px-4 disabled:opacity-50"
          >
            {mutation.isPending ? <ActivityIndicator size="small" /> : null}
            <Text className="text-primary-foreground font-medium">
              {t("common.save")}
            </Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}
