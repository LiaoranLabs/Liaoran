import {
  createLocalLabel,
  deleteLocalLabel,
  type Label,
  type LabelKind,
} from "@liaoran/shared";
import { useLabels } from "@liaoran/shared/hooks/use-labels";
import { resolveChipHex } from "@liaoran/shared/util/chip-color";
import { AtSign, Check, Plus, Search, Tag, Trash2, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { localFirstClient } from "../lib/local-first";
import { formatCopy } from "../lib/i18n-format";
import { useI18n } from "../lib/i18n";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";

interface LabelPickerSheetProps {
  open: boolean;
  selectedNames: string[];
  onCommit: (names: string[]) => void;
  onClose: () => void;
  /** Filter the picker to one kind. Defaults to "label". */
  kind?: LabelKind;
  /** Filter pickers are selection-only; task editors can still manage labels. */
  allowManageLabels?: boolean;
  showSearch?: boolean;
}

function normalizeName(name: string, kind: LabelKind): string {
  const trimmed = name.trim();
  if (kind !== "context") return trimmed;
  const stripped = trimmed.replace(/^@+/, "");
  return stripped ? `@${stripped}` : "";
}

function labelKey(name: string, kind: LabelKind): string {
  return normalizeName(name, kind).toLowerCase();
}

function displayName(name: string, kind: LabelKind): string {
  return kind === "context" ? normalizeName(name, kind) : name;
}

// Copy `names` without whichever entry matches `name`'s label key, and
// report whether one was there — the shared base for select/toggle/remove.
function removeName(
  names: Iterable<string>,
  name: string,
  kind: LabelKind,
): { next: Set<string>; existed: boolean } {
  const key = labelKey(name, kind);
  const next = new Set(names);
  const existing = Array.from(next).find(
    (value) => labelKey(value, kind) === key,
  );
  if (existing) next.delete(existing);
  return { next, existed: existing !== undefined };
}

function selectName(
  names: Iterable<string>,
  name: string,
  kind: LabelKind,
): Set<string> {
  const { next } = removeName(names, name, kind);
  next.add(name);
  return next;
}

function toggleName(
  names: Iterable<string>,
  name: string,
  kind: LabelKind,
): Set<string> {
  const { next, existed } = removeName(names, name, kind);
  if (!existed) next.add(name);
  return next;
}

function matchesQuery(label: Label, kind: LabelKind, query: string): boolean {
  const q = query.trim().replace(/^@+/, "").toLowerCase();
  if (!q) return true;
  return displayName(label.name, kind)
    .replace(/^@+/, "")
    .toLowerCase()
    .includes(q);
}

type PickerRow =
  | { type: "create"; name: string }
  | { type: "label"; label: Label }
  | { type: "separator"; id: string };

const LABEL_COLOR_OPTIONS = [
  "red",
  "orange",
  "amber",
  "yellow",
  "green",
  "blue",
  "violet",
  "pink",
  "gray",
];

function CheckboxIndicator({ checked }: { checked: boolean }) {
  return (
    <View
      className={
        checked
          ? "h-5 w-5 items-center justify-center rounded border border-primary bg-primary"
          : "h-5 w-5 rounded border border-border bg-background"
      }
    >
      {checked && (
        <UiIcon
          as={Check}
          className="text-primary-foreground"
          size={14}
          strokeWidth={3}
        />
      )}
    </View>
  );
}

export function LabelPickerSheet({
  open,
  selectedNames,
  onCommit,
  onClose,
  kind = "label",
  allowManageLabels = true,
  showSearch = true,
}: LabelPickerSheetProps) {
  const { t } = useI18n();
  // Labels are global; filter by kind for this picker.
  const { data: labelsData } = useLabels(kind);
  const labels = useMemo(() => labelsData ?? [], [labelsData]);
  const title =
    kind === "context" ? t("mobile.label.contexts") : t("mobile.label.labels");

  // Local draft state so the user can toggle multiple labels before committing
  // on Done. Creating from search commits immediately for task editors.
  const [draft, setDraft] = useState<Set<string>>(new Set(selectedNames));
  const [query, setQuery] = useState("");
  const [createColor, setCreateColor] = useState("gray");
  useEffect(() => {
    if (open) {
      setDraft(new Set(selectedNames));
      setQuery("");
      setCreateColor("gray");
    }
  }, [open, selectedNames]);

  // Task editors (allowManageLabels) commit live on every draft change;
  // pure pickers batch into the Done button.
  function applyDraft(next: Set<string>) {
    setDraft(next);
    if (allowManageLabels) onCommit(Array.from(next));
  }

  function toggle(name: string) {
    applyDraft(toggleName(draft, name, kind));
  }

  const draftKeys = useMemo(
    () => new Set(Array.from(draft).map((name) => labelKey(name, kind))),
    [draft, kind],
  );

  const filteredLabels = useMemo(
    () => labels.filter((label) => matchesQuery(label, kind, query)),
    [kind, labels, query],
  );
  const selectedLabels = filteredLabels.filter((label) =>
    draftKeys.has(labelKey(label.name, kind)),
  );
  const unselectedLabels = filteredLabels.filter(
    (label) => !draftKeys.has(labelKey(label.name, kind)),
  );
  const normalizedQuery = normalizeName(query, kind);
  const exactQueryMatch = normalizedQuery
    ? labels.find(
        (label) => labelKey(label.name, kind) === labelKey(normalizedQuery, kind),
      )
    : undefined;
  const canCreate =
    allowManageLabels && normalizedQuery.length > 0 && !exactQueryMatch;
  const rows: PickerRow[] = useMemo(() => {
    const next: PickerRow[] = [];
    if (canCreate) next.push({ type: "create", name: normalizedQuery });
    next.push(
      ...selectedLabels.map((label): PickerRow => ({ type: "label", label })),
    );
    if (selectedLabels.length > 0 && unselectedLabels.length > 0) {
      next.push({ type: "separator", id: "selected-unselected" });
    }
    next.push(
      ...unselectedLabels.map((label): PickerRow => ({ type: "label", label })),
    );
    return next;
  }, [canCreate, normalizedQuery, selectedLabels, unselectedLabels]);

  async function handleQuerySubmit() {
    const name = normalizedQuery;
    if (!name) return;
    if (exactQueryMatch) {
      applyDraft(selectName(draft, exactQueryMatch.name, kind));
      setQuery("");
      return;
    }
    if (!allowManageLabels) return;
    await createLocalLabel(localFirstClient, {
      name,
      kind,
      color: kind === "context" ? "blue" : createColor,
    });
    applyDraft(selectName(draft, name, kind));
    setQuery("");
  }

  function handleDelete(name: string) {
    Alert.alert(
      kind === "context"
        ? t("mobile.label.deleteContextTitle")
        : t("mobile.label.deleteLabelTitle"),
      formatCopy(t("mobile.label.deleteMessage"), {
        name: displayName(name, kind),
      }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          onPress: () => {
            void deleteLocalLabel(localFirstClient, name);
            applyDraft(removeName(draft, name, kind).next);
          },
        },
      ],
    );
  }

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">{title}</Text>
        <Pressable
          onPress={() => {
            onCommit(Array.from(draft));
            onClose();
          }}
          hitSlop={8}
        >
          <Text className="text-primary text-base font-medium">
            {t("mobile.common.done")}
          </Text>
        </Pressable>
      </View>

      {showSearch && (
        <View className="px-4 py-3 border-b border-border">
          <View className="flex-row items-center rounded-md bg-muted/20 px-3">
            <UiIcon as={Search} className="text-muted-foreground" size={16} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => {
                void handleQuerySubmit();
              }}
              placeholder={
                kind === "context"
                  ? t("task.detail.contextPickerPlaceholder")
                  : t("task.detail.labelPickerPlaceholder")
              }
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              className="ml-2 flex-1 text-foreground"
              style={{
                fontSize: 16,
                lineHeight: 20,
                paddingVertical: 10,
                textAlignVertical: "center",
                includeFontPadding: false,
              }}
            />
          </View>
        </View>
      )}

      <FlatList
        style={{ flexShrink: 1 }}
        data={rows}
        keyExtractor={(item) =>
          item.type === "label"
            ? `label:${item.label.name}`
            : item.type === "create"
              ? `create:${item.name}`
              : item.id
        }
        ListEmptyComponent={
          <View className="px-4 py-8">
            <Text className="text-muted-foreground text-center text-sm">
              {kind === "context"
                ? t("task.detail.noContextMatches")
                : t("task.detail.noLabelMatches")}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          if (item.type === "separator") {
            return <View className="h-px bg-border mx-4 my-1" />;
          }
          if (item.type === "create") {
            return (
              <View className="border-b border-border">
                <Pressable
                  onPress={() => {
                    void handleQuerySubmit();
                  }}
                  className="flex-row items-center px-4 py-3 active:bg-muted/20"
                >
                  <View className="w-5 h-5 rounded items-center justify-center bg-primary/15">
                    <UiIcon as={Plus} className="text-primary" size={14} />
                  </View>
                  <Text className="text-foreground text-base ml-3 flex-1">
                    {formatCopy(
                      t(
                        kind === "context"
                          ? "task.detail.createContextFromQuery"
                          : "task.detail.createLabelFromQuery",
                      ),
                      { name: item.name },
                    )}
                  </Text>
                </Pressable>
                {allowManageLabels && kind === "label" && (
                  <View className="flex-row items-center gap-2 px-4 pb-3">
                    {LABEL_COLOR_OPTIONS.map((color) => {
                      const hex = resolveChipHex(color);
                      const selected = createColor === color;
                      return (
                        <Pressable
                          key={color}
                          onPress={() => setCreateColor(color)}
                          accessibilityRole="button"
                          accessibilityLabel={formatCopy(
                            t("mobile.label.setColor"),
                            { color },
                          )}
                          accessibilityState={{ selected }}
                          className={`w-8 h-8 rounded-full items-center justify-center border ${
                            selected
                              ? "border-primary bg-primary/10"
                              : "border-border"
                          }`}
                        >
                          <View
                            className="w-4 h-4 rounded-full"
                            style={{ backgroundColor: hex ?? "#64748b" }}
                          />
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            );
          }
          const { label } = item;
          const isSelected = draftKeys.has(labelKey(label.name, kind));
          const iconColor = resolveChipHex(
            label.color ?? (kind === "context" ? "blue" : "gray"),
          ) ?? "#64748b";
          const KindIcon = kind === "context" ? AtSign : Tag;
          return (
            <Pressable
              onPress={() => toggle(label.name)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <CheckboxIndicator checked={isSelected} />
              <KindIcon
                color={iconColor}
                size={18}
                style={{ marginLeft: 12 }}
              />
              <Text className="text-foreground text-base ml-3 flex-1">
                {displayName(label.name, kind)}
              </Text>
              {allowManageLabels && (
                <Pressable
                  onPress={() => handleDelete(label.name)}
                  hitSlop={8}
                  className="ml-3 p-1"
                >
                  <UiIcon
                    as={Trash2}
                    className="text-muted-foreground"
                    size={16}
                  />
                </Pressable>
              )}
            </Pressable>
          );
        }}
      />
    </BottomSheet>
  );
}
