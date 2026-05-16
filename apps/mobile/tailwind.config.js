/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        background: "#0f1011",
        foreground: "#f7f8f8",
        card: "#191a1b",
        popover: "#191a1b",
        primary: { DEFAULT: "#5e6ad2", foreground: "#ffffff" },
        secondary: { DEFAULT: "#28282c", foreground: "#d0d6e0" },
        accent: { DEFAULT: "#28282c", foreground: "#d0d6e0" },
        muted: { DEFAULT: "#28282c", foreground: "#8a8f98" },
        destructive: "#ef4444",
        border: "rgba(255,255,255,0.08)",
        ring: "#7170ff",
        emerald: { 400: "#34d399", 500: "#10b981" },
      },
      borderRadius: {
        DEFAULT: "0.375rem",
        xl: "0.75rem",
      },
    },
  },
};
