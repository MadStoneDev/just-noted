// A notebook's cover, as the web's cover picker: Colours, Gradients, Photos
// (the website's stock covers) and Upload (a photo from the phone, at most
// 1600 px, re-encoded as JPEG under the 2 MB limit, stored in R2 by the
// server). A colour, gradient or photo is saved with PATCH; an upload with
// POST …/cover. All need a connection.
import {
  COVER_GRADIENTS,
  COVER_PHOTOS,
  COVER_UPLOAD_MAX_BYTES,
  NOTEBOOK_COVER_COLOURS,
  type Notebook,
} from "@justnoted/core";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { IconCheck, IconPhoto } from "@/components/icons";
import { NotebookCover } from "@/components/notebook-cover";
import { showAlert } from "@/components/dialog";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

type Tab = "colors" | "gradients" | "photos" | "upload";
const TABS: { id: Tab; label: string }[] = [
  { id: "colors", label: "Colours" },
  { id: "gradients", label: "Gradients" },
  { id: "photos", label: "Photos" },
  { id: "upload", label: "Upload" },
];

function tabFor(type: string | undefined): Tab {
  return type === "gradient" ? "gradients" : type === "photo" ? "photos" : type === "custom" ? "upload" : "colors";
}

async function fileSize(uri: string): Promise<number> {
  try {
    return (await (await fetch(uri)).blob()).size;
  } catch {
    return 0;
  }
}

/** The picked photo as an upload: at most 1600 px, JPEG; smaller again if still over 2 MB. */
async function coverFile(a: ImagePicker.ImagePickerAsset): Promise<{ uri: string; mime: string; name: string } | null> {
  for (const [max, q] of [
    [1600, 0.82],
    [1200, 0.7],
  ] as const) {
    const ctx = ImageManipulator.manipulate(a.uri);
    if (a.width > max || a.height > max) ctx.resize(a.width >= a.height ? { width: max } : { height: max });
    const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: q });
    if ((await fileSize(out.uri)) <= COVER_UPLOAD_MAX_BYTES) return { uri: out.uri, mime: "image/jpeg", name: "cover.jpg" };
  }
  return null;
}

export function CoverPicker({ notebook, onDone }: { notebook: Notebook; onDone: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [tab, setTab] = useState<Tab>(tabFor(notebook.coverType));
  const [busy, setBusy] = useState(false);
  const isCurrent = (type: string, value: string) => notebook.coverType === type && notebook.coverValue?.toLowerCase() === value.toLowerCase();

  const choose = async (coverType: "color" | "gradient" | "photo", coverValue: string) => {
    if (busy || isCurrent(coverType, coverValue)) return;
    setBusy(true);
    const r = await notes.updateNotebook(notebook.id, { coverType, coverValue });
    setBusy(false);
    if (!r.ok) return showAlert("Couldn't change the cover", r.error);
    onDone();
  };

  const upload = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1, allowsEditing: true, aspect: [4, 3] });
    if (r.canceled || !r.assets?.[0]) return;
    setBusy(true);
    try {
      const file = await coverFile(r.assets[0]);
      if (!file) return showAlert("That photo is too large", "Try another one (up to 2 MB after resizing).");
      const res = await notes.uploadNotebookCover(notebook.id, file);
      if (!res.ok) return showAlert("Couldn't upload the cover", res.error);
      onDone();
    } catch {
      showAlert("That photo can't be used", "Try another one.");
    } finally {
      setBusy(false);
    }
  };

  const tile = (key: string, selected: boolean, label: string, onPress: () => void, cover: { coverType: string; coverValue: string }) => (
    <Pressable key={key} onPress={onPress} disabled={busy} style={s.tileWrap} accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={label}>
      <NotebookCover notebook={cover} style={[s.tile, selected && s.tileOn]}>
        {selected ? (
          <View style={s.tick}>
            <IconCheck size={14} color="#fff" strokeWidth={3} />
          </View>
        ) : null}
      </NotebookCover>
    </Pressable>
  );

  return (
    <View>
      <View style={s.tabs} accessibilityRole="tablist">
        {TABS.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} style={[s.tab, tab === t.id && s.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }}>
            <Text style={[s.tabText, tab === t.id && s.tabTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.grid}>
        {tab === "colors"
          ? NOTEBOOK_COVER_COLOURS.map((c) => tile(c.hex, isCurrent("color", c.hex), c.name, () => void choose("color", c.hex), { coverType: "color", coverValue: c.hex }))
          : tab === "gradients"
            ? COVER_GRADIENTS.map((g) => tile(g.name, isCurrent("gradient", g.value), `${g.name} gradient`, () => void choose("gradient", g.value), { coverType: "gradient", coverValue: g.value }))
            : tab === "photos"
              ? COVER_PHOTOS.map((p) => tile(p.name, isCurrent("photo", p.path), `${p.name} photo`, () => void choose("photo", p.path), { coverType: "photo", coverValue: p.path }))
              : null}
      </View>
      {tab === "upload" ? (
        <View style={s.upload}>
          {notebook.coverType === "custom" && notebook.coverValue ? (
            <NotebookCover notebook={notebook} style={s.preview} />
          ) : null}
          <Pressable onPress={() => void upload()} disabled={busy} style={[s.uploadBtn, busy && { opacity: 0.5 }]} accessibilityRole="button">
            <IconPhoto size={18} color={theme.colors.accentText} />
            <Text style={s.uploadText}>{notebook.coverType === "custom" ? "Choose another photo" : "Choose a photo"}</Text>
          </Pressable>
          <Text style={s.hint}>JPEG, PNG or WebP. Resized to fit, up to 2 MB.</Text>
        </View>
      ) : null}
      {busy ? <ActivityIndicator style={{ marginTop: theme.space.md }} color={theme.colors.accentText} /> : null}
    </View>
  );
}

const styles = ({ colors, space, radius, type }: Theme) =>
  StyleSheet.create({
    tabs: { flexDirection: "row", backgroundColor: colors.raisedSoft, borderRadius: radius.md, padding: 3, marginBottom: space.md },
    tab: { flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: radius.sm },
    tabOn: { backgroundColor: colors.raised },
    tabText: { color: colors.ink3, fontSize: type.meta, fontWeight: "600" },
    tabTextOn: { color: colors.ink },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    tileWrap: { width: "23%" },
    tile: { aspectRatio: 4 / 3, borderRadius: radius.md, borderWidth: 2, borderColor: "transparent", alignItems: "flex-end", padding: 4 },
    tileOn: { borderColor: colors.accentFill },
    tick: { backgroundColor: "rgba(0,0,0,0.45)", borderRadius: 10, padding: 2 },
    upload: { alignItems: "center", gap: space.sm },
    preview: { width: "60%", aspectRatio: 4 / 3, borderRadius: radius.md },
    uploadBtn: { flexDirection: "row", alignItems: "center", gap: space.sm, borderWidth: 1, borderColor: colors.accentTintBorder, backgroundColor: colors.accentTint, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: space.sm },
    uploadText: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    hint: { color: colors.ink4, fontSize: type.label },
  });
