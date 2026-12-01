// A row of colour swatches (notebook colours, tag colours); the chosen one has a ring and a tick.
import { IconCheck } from "@/components/icons";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "@/theme";

export function Swatches<T extends string>({
  values,
  value,
  onChange,
  colourOf,
  labelOf,
}: {
  values: readonly T[];
  value: T | null;
  onChange: (v: T) => void;
  /** The hex shown for a value. */
  colourOf: (v: T) => string;
  /** Spoken name for a value. */
  labelOf?: (v: T) => string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.row} accessibilityRole="radiogroup">
      {values.map((v) => {
        const on = v === value;
        return (
          <Pressable
            key={v}
            onPress={() => onChange(v)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={labelOf ? labelOf(v) : v}
            hitSlop={4}
            style={[styles.ring, { borderColor: on ? theme.colors.ink : "transparent" }]}
          >
            <View style={[styles.swatch, { backgroundColor: colourOf(v) }]}>
              {on ? <IconCheck size={16} color="#FFFFFF" strokeWidth={2.5} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // Eight to a row on a phone (the web's picker rows: vibrant, darker, neutrals).
  row: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  ring: { borderWidth: 2, borderRadius: 20, padding: 2 },
  swatch: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
