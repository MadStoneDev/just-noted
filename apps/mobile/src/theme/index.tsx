import { useColorScheme } from "react-native";
import { dark, light, radius, space, type, type ThemeColors } from "./tokens";

export interface Theme {
  scheme: "light" | "dark";
  colors: ThemeColors;
  type: typeof type;
  space: typeof space;
  radius: typeof radius;
}

/** Follows the OS setting (app.json userInterfaceStyle: "automatic"). */
export function useTheme(): Theme {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  return { scheme, colors: scheme === "dark" ? dark : light, type, space, radius };
}
