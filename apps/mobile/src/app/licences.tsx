// Settings › About › Open-source licences: every package the app ships, from
// licences.generated.json (scripts/generate-licences.mjs reads the installed
// dependency tree). Tap one to read its licence.
import { useMemo, useState } from "react";
import { FlatList, Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import data from "@/lib/licences.generated.json";
import { filterLicences, type LicenceEntry } from "@/lib/licences";
import { IconChevronDown, IconChevronRight } from "@/components/icons";
import { useTheme, type Theme } from "@/theme";

const all = data.packages as LicenceEntry[];
const texts = data.texts as string[];

export default function Licences() {
  const theme = useTheme();
  const s = styles(theme);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const list = useMemo(() => filterLicences(all, q), [q]);

  return (
    <FlatList
      style={s.screen}
      data={list}
      keyExtractor={(p) => `${p.name}@${p.version}`}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={30}
      ListHeaderComponent={
        <View style={s.header}>
          <Text style={s.intro}>
            JustNoted is built with {all.length} open-source packages. Thank you to everyone who made them. Tap one to read its licence.
          </Text>
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search packages"
            placeholderTextColor={theme.colors.ink5}
            style={s.search}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search packages"
          />
        </View>
      }
      renderItem={({ item }) => {
        const key = `${item.name}@${item.version}`;
        const expanded = open === key;
        const Chevron = expanded ? IconChevronDown : IconChevronRight;
        return (
          <View style={s.item}>
            <Pressable onPress={() => setOpen(expanded ? null : key)} style={s.row} accessibilityRole="button" accessibilityState={{ expanded }}>
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{item.name}</Text>
                <Text style={s.meta}>
                  {item.version} · {item.licence}
                </Text>
              </View>
              <Chevron size={18} color={theme.colors.ink5} />
            </Pressable>
            {expanded ? (
              <View style={s.body}>
                {item.repository ? (
                  <Text style={s.link} onPress={() => void Linking.openURL(item.repository!).catch(() => {})}>
                    {item.repository}
                  </Text>
                ) : null}
                <Text style={s.text} selectable>
                  {item.text !== null ? texts[item.text] : `Licensed under ${item.licence}. The package doesn't include the licence text; see its repository.`}
                </Text>
              </View>
            ) : null}
          </View>
        );
      }}
    />
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    header: { padding: space.lg, gap: space.md },
    intro: { color: colors.ink3, fontSize: type.meta, lineHeight: 19 },
    search: {
      color: colors.ink,
      fontSize: type.body,
      backgroundColor: colors.raised,
      borderColor: colors.hairline,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
    item: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline, marginHorizontal: space.lg },
    row: { flexDirection: "row", alignItems: "center", paddingVertical: space.md, gap: space.md },
    name: { color: colors.ink, fontSize: type.body },
    meta: { color: colors.ink4, fontSize: type.meta, marginTop: 2 },
    body: { paddingBottom: space.md, gap: space.sm },
    link: { color: colors.accentText, fontSize: type.meta },
    text: { color: colors.ink3, fontSize: 12, lineHeight: 17, fontFamily: "monospace" },
  });
