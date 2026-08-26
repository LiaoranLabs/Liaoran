import { StyleSheet } from "react-native";
import { singleLineInputStyle } from "./text-metrics";



export const searchInputStyles = StyleSheet.create({
  standard: {
    ...singleLineInputStyle({ height: 40, fontSize: 16 }),
    minWidth: 0,
    backgroundColor: "transparent",
  },
  compact: {
    ...singleLineInputStyle({ height: 20, fontSize: 16 }),
    minWidth: 0,
    paddingHorizontal: 0,
    margin: 0,
    backgroundColor: "transparent",
  },
});
