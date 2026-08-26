import { Alert, Platform } from "react-native";




export function showAlert(title: string, message?: string): void {
  if (Platform.OS === "web") {
    const alertFn = (globalThis as { alert?: (text: string) => void }).alert;
    alertFn?.(message ? `${title}\n\n${message}` : title);
    return;
  }
  Alert.alert(title, message);
}

export function confirmDestructive(options: {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
}): void {
  if (Platform.OS === "web") {
    const confirmFn = (globalThis as { confirm?: (text: string) => boolean })
      .confirm;
    if (confirmFn?.(`${options.title}\n\n${options.message}`)) {
      options.onConfirm();
    }
    return;
  }
  Alert.alert(options.title, options.message, [
    { text: options.cancelLabel, style: "cancel" },
    {
      text: options.confirmLabel,
      style: "destructive",
      onPress: options.onConfirm,
    },
  ]);
}
