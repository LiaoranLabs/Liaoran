declare global {
  interface Window {
    liaoranDesktop?: {
      chooseDirectory(options?: {
        title?: string;
        defaultPath?: string;
      }): Promise<string | null>;
      openExternal(url: string): Promise<void>;
    };
  }
}

export function hasDesktopDirectoryPicker() {
  return typeof window !== "undefined" && typeof window.liaoranDesktop?.chooseDirectory === "function";
}

export async function chooseDirectory(options?: {
  title?: string;
  defaultPath?: string;
}) {
  if (!hasDesktopDirectoryPicker()) return null;
  return window.liaoranDesktop!.chooseDirectory(options);
}

export async function openExternal(url: string) {
  if (typeof window === "undefined") return;
  if (typeof window.liaoranDesktop?.openExternal === "function") {
    await window.liaoranDesktop.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
