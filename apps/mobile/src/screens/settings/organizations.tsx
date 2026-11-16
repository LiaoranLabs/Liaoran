import {
  isOrganizationLimitError,
  nextPlanEntry,
  type OrganizationDetail,
  type OrganizationInvitation,
  type OrganizationMember,
  type SpaceRole,
  type SpaceSummary,
  type SpacesResponse,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Building2,
  Check,
  Plus,
  UserRound,
} from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { personalApi } from "../../api/client";
import { BottomSheet } from "../../components/bottom-sheet";
import { Icon } from "../../components/ui/icon";
import { confirmDestructive, showAlert } from "../../lib/alerts";
import { formatCopy } from "../../lib/i18n-format";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";
import {
  acceptMobileInvitation,
  openPersonalBilling,
  switchMobileSpace,
  useSpaces,
} from "../../lib/spaces";
import { getSpaceSnapshot, useSpaceSnapshot } from "../../stores/space-store";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-3 rounded-xl border border-border bg-card p-4">
      <Text
        accessibilityRole="header"
        className="text-base font-semibold text-foreground"
      >
        {title}
      </Text>
      {children}
    </View>
  );
}

function Action({
  label,
  onPress,
  disabled,
  destructive,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-11 items-center justify-center rounded-lg border border-border px-3 py-2 active:bg-muted ${disabled ? "opacity-40" : ""}`}
    >
      <Text
        className={`font-medium text-sm ${destructive ? "text-destructive" : "text-foreground"}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export default function OrganizationsSettingsScreen() {
  const { t } = useI18n();
  const { back } = useSettingsNavigation();
  const qc = useQueryClient();
  const snapshot = useSpaceSnapshot();
  const { space, userId, switching } = snapshot;
  const spaces = useSpaces();
  const creation = spaces.data?.organizationCreation;
  const creationBlocked = creation?.allowed === false;
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [organizationName, setOrganizationName] = useState(space?.name ?? "");
  const organizationId = space?.kind === "organization" ? space.id : null;
  const detail = useQuery({
    queryKey: ["organization", userId, organizationId],
    enabled: !!organizationId,
    queryFn: ({ signal }) =>
      personalApi.get<OrganizationDetail>(
        `/organizations/${encodeURIComponent(organizationId!)}`,
        signal,
      ),
    retry: false,
  });
  const owner = space?.role === "owner" && !!organizationId;
  useEffect(() => {
    setOrganizationName(detail.data?.organization.name ?? space?.name ?? "");
  }, [detail.data?.organization.name, space?.name]);
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["spaces"] }),
        qc.invalidateQueries({ queryKey: ["organization"] }),
        qc.invalidateQueries({ queryKey: ["organization-people"] }),
      ]);
    },
    onError: (error) => {
      if (getSpaceSnapshot().userId !== userId) return;
      if (isOrganizationLimitError(error)) {
        void spaces.refetch();
        return;
      }
      showAlert(
        t("spaces.actionFailed"),
        error instanceof Error ? error.message : undefined,
      );
    },
  });
  const busy = action.isPending || switching;
  const run = (operation: () => Promise<void>) => action.mutate(operation);
  const confirm = (
    title: string,
    message: string,
    operation: () => Promise<void>,
  ) =>
    confirmDestructive({
      title,
      message,
      confirmLabel: title,
      cancelLabel: t("common.cancel"),
      onConfirm: () => run(operation),
    });
  const returnPersonal = async () => {
    const result = await personalApi.get<SpacesResponse>("/spaces");
    const personal = result.spaces.find(
      (entry) => entry.kind === "personal" && entry.id === userId,
    );
    if (personal) await switchMobileSpace(personal, { clearCurrent: true });
  };
  const accept = (invitation: OrganizationInvitation) =>
    run(async () => {
      if (
        !(await acceptMobileInvitation(invitation, userId)) &&
        getSpaceSnapshot().epoch === snapshot.epoch
      )
        throw new Error(t("spaces.actionFailed"));
    });
  const changeRole = (member: OrganizationMember, next: SpaceRole) => {
    const update = async () => {
      try {
        await personalApi.patch(
          `/organizations/${organizationId}/members/${encodeURIComponent(member.userId)}`,
          { role: next },
        );
      } catch (error) {
        if (!isOrganizationLimitError(error)) throw error;
        throw new Error(t("spaces.teamTransferLimit"));
      }
    };
    if (next === "owner")
      confirm(
        t("spaces.transferOwnership"),
        t("spaces.transferConfirm").replace("{name}", member.name),
        update,
      );
    else run(update);
  };
  const choose = (entry: SpaceSummary) => run(() => switchMobileSpace(entry));

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("agentDetail.back")}
          onPress={() => back("/(tabs)/settings")}
          hitSlop={8}
        >
          <Icon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text
          accessibilityRole="header"
          className="text-base font-semibold text-foreground"
        >
          {t("spaces.title")}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("spaces.create")}
          onPress={() => setCreateOpen(true)}
          hitSlop={8}
        >
          <Icon as={Plus} className="text-foreground" size={22} />
        </Pressable>
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="w-full max-w-2xl self-center p-4 pb-10 gap-5"
      >
        {spaces.data?.invitations.length ? (
          <Card title={t("spaces.invitations")}>
            {spaces.data.invitations.map((invitation) => (
              <View
                key={invitation.id}
                className="gap-2 border-t border-border pt-3"
              >
                <Text className="font-medium text-foreground">
                  {invitation.organizationName}
                </Text>
                <Text className="text-muted-foreground text-sm">
                  {t(`spaces.${invitation.role}`)} ·{" "}
                  {t("spaces.expires").replace(
                    "{date}",
                    new Date(invitation.expiresAt).toLocaleDateString(),
                  )}
                </Text>
                <Action
                  label={t("spaces.accept")}
                  disabled={busy}
                  onPress={() => accept(invitation)}
                />
              </View>
            ))}
          </Card>
        ) : null}

        <Card title={t("spaces.yourTeams")}>
          {spaces.isLoading ? <ActivityIndicator /> : null}
          {spaces.data?.spaces.map((entry) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityState={{
                selected: space?.id === entry.id,
                disabled: busy,
              }}
              disabled={busy}
              onPress={() => choose(entry)}
              className="min-h-14 flex-row items-center gap-3 rounded-lg py-2"
            >
              <Icon
                as={entry.kind === "organization" ? Building2 : UserRound}
                className="text-muted-foreground"
                size={20}
              />
              <View className="flex-1 gap-1">
                <Text className="text-foreground font-medium">
                  {entry.kind === "personal"
                    ? t("spaces.personal")
                    : entry.name}
                </Text>
                <Text className="text-muted-foreground text-xs">
                  {entry.kind === "personal"
                    ? t("spaces.personalDescription")
                    : t(`spaces.${entry.role}`)}
                </Text>
              </View>
              {space?.id === entry.id ? (
                <Icon as={Check} className="text-primary" size={18} />
              ) : null}
            </Pressable>
          ))}
          {spaces.isError ? (
            <Action
              label={t("spaces.retry")}
              onPress={() => void spaces.refetch()}
            />
          ) : null}
        </Card>

        {organizationId ? (
          <>
            <View className="gap-1 px-1 pt-2">
              <Text
                accessibilityRole="header"
                className="text-lg font-semibold text-foreground"
              >
                {space?.name}
              </Text>
              <Text className="text-muted-foreground text-sm">
                {t("spaces.sharedDescription")}
              </Text>
            </View>
            <Card title={t("spaces.members")}>
              <Text className="text-muted-foreground text-sm">
                {t("spaces.roleDescription")}
              </Text>
              <Text className="text-muted-foreground text-sm">
                {t("spaces.ownerDescription")}
              </Text>
              {detail.isLoading ? <ActivityIndicator /> : null}
              {detail.isError ? (
                <Action
                  label={t("spaces.retry")}
                  onPress={() => void detail.refetch()}
                />
              ) : null}
              {detail.data?.members.map((member) => (
                <View
                  key={member.userId}
                  className="gap-2 border-t border-border pt-3"
                >
                  <View className="flex-row items-center gap-2">
                    <Text className="flex-1 font-medium text-foreground">
                      {member.name}
                    </Text>
                    <Text className="text-muted-foreground text-xs">
                      {t(`spaces.${member.role}`)}
                    </Text>
                  </View>
                  <Text selectable className="text-muted-foreground text-sm">
                    {member.email}
                  </Text>
                  {owner && member.userId !== userId ? (
                    <View className="flex-row flex-wrap gap-2">
                      {(["editor", "viewer"] as const).map((next) => (
                        <Action
                          key={next}
                          label={t(`spaces.${next}`)}
                          disabled={busy || member.role === next}
                          onPress={() => changeRole(member, next)}
                        />
                      ))}
                      <Action
                        label={t("spaces.transferOwnership")}
                        disabled={busy}
                        onPress={() => changeRole(member, "owner")}
                      />
                      <Action
                        label={t("spaces.remove")}
                        destructive
                        disabled={busy}
                        onPress={() =>
                          confirm(
                            t("spaces.remove"),
                            t("spaces.removeConfirm").replace(
                              "{name}",
                              member.name,
                            ),
                            async () => {
                              await personalApi.delete(
                                `/organizations/${organizationId}/members/${encodeURIComponent(member.userId)}`,
                              );
                            },
                          )
                        }
                      />
                    </View>
                  ) : null}
                </View>
              ))}
              {owner ? (
                <View className="gap-3 border-t border-border pt-3">
                  <Text className="font-medium text-foreground">
                    {t("spaces.invite")}
                  </Text>
                  <TextInput
                    accessibilityLabel={t("spaces.email")}
                    placeholder={t("spaces.emailPlaceholder")}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    textContentType="emailAddress"
                    editable={!busy}
                    className="min-h-11 rounded-lg border border-border px-3 text-foreground"
                  />
                  <View className="flex-row gap-2">
                    {(["editor", "viewer"] as const).map((next) => (
                      <Pressable
                        key={next}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: role === next }}
                        onPress={() => setRole(next)}
                        className={`flex-1 min-h-11 items-center justify-center rounded-lg border px-3 ${role === next ? "border-primary bg-primary/10" : "border-border"}`}
                      >
                        <Text className="text-foreground">
                          {t(`spaces.${next}`)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <Action
                    label={t("spaces.invite")}
                    disabled={
                      busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
                    }
                    onPress={() =>
                      run(async () => {
                        await personalApi.post(
                          `/organizations/${organizationId}/invitations`,
                          { email: email.trim(), role },
                        );
                        setEmail("");
                        showAlert(t("spaces.inviteSuccess"));
                      })
                    }
                  />
                  {detail.data?.invitations.map((invitation) => (
                    <View
                      key={invitation.id}
                      className="gap-2 border-t border-border pt-3"
                    >
                      <Text className="text-foreground">
                        {invitation.email}
                      </Text>
                      <Text className="text-muted-foreground text-xs">
                        {t(`spaces.${invitation.role}`)} · {t("spaces.pending")}
                      </Text>
                      <Action
                        label={t("spaces.revoke")}
                        disabled={busy}
                        onPress={() =>
                          run(async () => {
                            await personalApi.delete(
                              `/organizations/${organizationId}/invitations/${invitation.id}`,
                            );
                          })
                        }
                      />
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>
            <Card title={t("spaces.organizationSettings")}>
              <Text className="text-muted-foreground text-sm">
                {t("spaces.independentBilling")}
              </Text>
              {owner ? (
                <>
                  <TextInput
                    accessibilityLabel={t("spaces.name")}
                    value={organizationName}
                    onChangeText={setOrganizationName}
                    maxLength={100}
                    className="min-h-11 rounded-lg border border-border px-3 text-foreground"
                    editable={!busy}
                  />
                  <Action
                    label={t("spaces.save")}
                    disabled={
                      busy ||
                      !organizationName.trim() ||
                      organizationName.trim() === space?.name
                    }
                    onPress={() =>
                      run(async () => {
                        await personalApi.patch(
                          `/organizations/${organizationId}`,
                          { name: organizationName.trim() },
                        );
                      })
                    }
                  />
                </>
              ) : null}
            </Card>
            <Card title={t("spaces.dangerZone")}>
              <Text className="text-muted-foreground text-sm">
                {t(
                  owner
                    ? "spaces.deleteDescription"
                    : "spaces.leaveDescription",
                )}
              </Text>
              <Action
                destructive
                disabled={busy}
                label={owner ? t("spaces.delete") : t("spaces.leave")}
                onPress={() =>
                  confirm(
                    owner ? t("spaces.delete") : t("spaces.leave"),
                    owner
                      ? t("spaces.deleteConfirm")
                      : t("spaces.leaveConfirm"),
                    async () => {
                      if (owner)
                        await personalApi.delete(
                          `/organizations/${organizationId}`,
                        );
                      else
                        await personalApi.post(
                          `/organizations/${organizationId}/leave`,
                        );
                      await returnPersonal();
                    },
                  )
                }
              />
            </Card>
          </>
        ) : null}
      </ScrollView>
      <BottomSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        maxHeightRatio={0.75}
      >
        <View className="gap-3 p-4">
          <Text
            accessibilityRole="header"
            className="text-lg font-semibold text-foreground"
          >
            {creationBlocked
              ? t("spaces.teamLimitReached")
              : t("spaces.create")}
          </Text>

          {creationBlocked ? (
            <>
              <Text className="text-muted-foreground text-sm">
                {formatCopy(t("spaces.teamLimitDescription"), {
                  count: creation.limit,
                })}
              </Text>
              {nextPlanEntry(creation.plan) ? (
                <Action
                  label={t("spaces.upgradePersonalPlan")}
                  disabled={busy}
                  onPress={() =>
                    run(async () => {
                      setCreateOpen(false);
                      if (!(await openPersonalBilling(userId)))
                        throw new Error(t("billing.checkoutUnavailable"));
                    })
                  }
                />
              ) : null}
            </>
          ) : (
            <>
              <Text className="text-muted-foreground text-sm">
                {t("spaces.createDescription")}
              </Text>
              <TextInput
                accessibilityLabel={t("spaces.name")}
                placeholder={t("spaces.namePlaceholder")}
                value={name}
                onChangeText={setName}
                maxLength={100}
                editable={!busy}
                returnKeyType="done"
                className="min-h-11 rounded-lg border border-border px-3 text-foreground"
              />
              <Action
                label={busy ? t("spaces.loading") : t("spaces.create")}
                disabled={busy || !name.trim()}
                onPress={() =>
                  run(async () => {
                    const result = await personalApi.post<{
                      organization: SpaceSummary;
                    }>("/organizations", { name: name.trim() });
                    setName("");
                    setCreateOpen(false);
                    await switchMobileSpace(result.organization);
                  })
                }
              />
            </>
          )}
        </View>
      </BottomSheet>
    </SafeAreaView>
  );
}
