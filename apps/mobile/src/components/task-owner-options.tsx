import { getAgentDisplayName } from "@liaoran/shared/agent/display-name";
import { Check, UserRound } from "lucide-react-native";
import { useEffect } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { organizationOwnerChoices } from "../lib/task-owner";
import { useAgents } from "../lib/use-agents";
import { useOrganizationPeople } from "../lib/use-organization-people";
import { useSpaceSnapshot } from "../stores/space-store";
import { LiaoranIcon } from "./logo-mark";
import { Icon } from "./ui/icon";

export function TaskOwnerOptions({
  active,
  assigneeId,
  onSelect,
  disabled,
  includeBots = false,
}: {
  active: boolean;
  assigneeId: string | null;
  onSelect: (id: string | null) => void;
  disabled?: boolean;
  includeBots?: boolean;
}) {
  const { t } = useI18n();
  const { userId, space, switching } = useSpaceSnapshot();
  const controlsDisabled = disabled || switching || space?.role === "viewer";
  const people = useOrganizationPeople();
  const { data: agents = [] } = useAgents({ enabled: active && includeBots });
  const { refetch } = people;
  useEffect(() => {
    if (active) void refetch();
  }, [active, refetch]);
  const members = organizationOwnerChoices(people.data ?? [], userId);
  const humanDisabled = controlsDisabled || people.isFetching || people.isError;
  return (
    <View>
      <Text
        accessibilityRole="header"
        className="px-4 pb-2 text-sm font-medium text-muted-foreground"
      >
        {t("task.owner.assign")}
      </Text>
      <OwnerChoice
        label={t("task.owner.unassigned")}
        selected={assigneeId === null}
        disabled={controlsDisabled}
        onPress={() => onSelect(null)}
      />
      {people.isFetching ? <ActivityIndicator className="py-3" /> : null}
      {people.isError ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void refetch()}
          className="min-h-11 justify-center px-4"
        >
          <Text className="text-destructive text-sm">
            {t("spaces.loadFailed")} · {t("spaces.retry")}
          </Text>
        </Pressable>
      ) : (
        members.map((member) => (
          <OwnerChoice
            key={member.id}
            label={
              member.id === userId
                ? t("task.owner.self").replace("{name}", member.name)
                : member.name
            }
            selected={member.id === assigneeId}
            disabled={humanDisabled}
            onPress={() => onSelect(member.id)}
          />
        ))
      )}
      {includeBots
        ? agents
            .filter((agent) => agent.botConfig != null)
            .map((agent) => (
              <OwnerChoice
                key={agent.id}
                bot
                label={getAgentDisplayName(agent, t("brand.agentName"))}
                selected={agent.id === assigneeId}
                disabled={controlsDisabled}
                onPress={() => onSelect(agent.id)}
              />
            ))
        : null}
    </View>
  );
}

function OwnerChoice({
  label,
  selected,
  onPress,
  disabled,
  bot,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  bot?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 flex-row items-center gap-3 px-4 py-3 active:bg-muted ${disabled ? "opacity-50" : ""}`}
    >
      <Icon
        as={bot ? LiaoranIcon : UserRound}
        size={18}
        className="text-muted-foreground"
      />
      <Text className="flex-1 text-foreground text-base">{label}</Text>
      {selected ? <Icon as={Check} size={17} className="text-primary" /> : null}
    </Pressable>
  );
}
