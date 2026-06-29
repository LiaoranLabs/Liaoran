import { StyleSheet } from "react-native";

export const searchInputStyles = StyleSheet.create({
  standard: {
    minWidth: 0,
    height: 40,
    fontSize: 16,
    lineHeight: 20,
    paddingVertical: 10,
    textAlignVertical: "center",
    includeFontPadding: false,
    backgroundColor: "transparent",
  },
  compact: {
    minWidth: 0,
    height: 20,
    fontSize: 16,
    lineHeight: 20,
    padding: 0,
    margin: 0,
    textAlignVertical: "center",
    includeFontPadding: false,
    backgroundColor: "transparent",
  },
});
