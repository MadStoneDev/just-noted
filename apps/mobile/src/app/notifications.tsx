import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "@/theme";

// The in-app notifications inbox arrives with sharing (milestone e); push is v1.1 (Q6).
export default function Notifications() {
  const { colors, type, space } = useTheme();
  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas, padding: space.xl }]}>
      <Text style={{ color: colors.ink3, fontSize: type.body, lineHeight: 23, textAlign: "center", marginTop: space.xxl }}>
        Share invites and chat messages show up here once sharing comes to the app (milestone e). Until then they're on the website.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
