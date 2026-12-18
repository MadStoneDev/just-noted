// Collab chat (milestone e): the web's chat panel (note-chat-panel.tsx) as a
// full-screen sheet over the note. Same server code and rules (chatActions
// through /api/v1): participants only; read-only ("Chat is read-only.") once
// the owner's plan no longer includes collaboration; 4000 characters; 20
// messages per 10 s; your own messages can be edited ("(edited)") and
// deleted ("Message deleted" for everyone, even when read-only).
//
// Attachments, one per message, held in the composer until Send (with an
// optional caption), as on the web: a photo (re-encoded to JPEG at most
// 1600 px, which drops its location data; a GIF is sent as is) or a voice
// message (recorded, played back, deleted or sent). Quote: select text in the
// note, then Quote here; tapping a message's quote jumps to it in the note
// (live notes only, as on the web).
import type { ChatAnchor, ChatMessage } from "@justnoted/api-client";
import { colorForUser } from "@justnoted/core";
import {
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  RecordingPresets,
} from "expo-audio";
import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { BottomSheet } from "@/components/bottom-sheet";
import { keyboardLift, sheetBottomPadding } from "@/components/bottom-sheet-math";
import { confirm, showAlert } from "@/components/dialog";
import {
  IconLock,
  IconMicrophone,
  IconPaperclip,
  IconPencil,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconPlayerStopFilled,
  IconQuote,
  IconSend,
  IconTrash,
  IconX,
} from "@/components/icons";
import { sendAttachment, useNoteChat } from "@/collab/chat";
import {
  canSubmit,
  chatErrorText,
  composerPlaceholder,
  durationLabel,
  messageTime,
  pickedImageKind,
  quoteText,
  RECORDING_MIME,
  textError,
  type ChatDraft,
} from "@/collab/chat-rules";
import { captureAnchor, showAnchor } from "@/editor/html-bus";
import * as haptics from "@/lib/haptics";
import { micAudio } from "@/speak/audio-lease";
import { accountApi } from "@/sync/api";
import { useTheme, type Theme } from "@/theme";

async function fileSize(uri: string): Promise<number> {
  try {
    return (await (await fetch(uri)).blob()).size;
  } catch {
    return 0;
  }
}

/** A photo as the web sends it: at most 1600 px, re-encoded (no EXIF). GIFs as they are. */
async function photoDraft(a: ImagePicker.ImagePickerAsset): Promise<ChatDraft> {
  if (pickedImageKind(a.mimeType, a.fileName) === "gif") {
    return { uri: a.uri, kind: "gif", mime: "image/gif", size: a.fileSize ?? (await fileSize(a.uri)) };
  }
  const ctx = ImageManipulator.manipulate(a.uri);
  const max = 1600;
  if (a.width > max || a.height > max) ctx.resize(a.width >= a.height ? { width: max } : { height: max });
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.82 });
  return { uri: out.uri, kind: "image", mime: "image/jpeg", size: await fileSize(out.uri) };
}

export function ChatSheet({
  visible,
  onClose,
  accountId,
  noteId,
  liveNote,
}: {
  visible: boolean;
  onClose: () => void;
  accountId: string;
  noteId: string;
  /** The note is open live (collaborative): quotes can be taken and jumped to. */
  liveNote: boolean;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const insets = useSafeAreaInsets();
  // The composer rides on the keyboard (a Modal is not resized for it: Android draws edge to edge).
  const keyboard = useReanimatedKeyboardAnimation();
  const bottomStyle = useAnimatedStyle(() => ({
    paddingBottom: sheetBottomPadding(insets.bottom, keyboard.progress.value, 0) + keyboardLift(keyboard.height.value),
  }));
  const { messages, canSend, loading, error, reload } = useNoteChat(accountId, noteId, visible);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [draft, setDraft] = useState<ChatDraft | null>(null);
  const [quote, setQuote] = useState<ChatAnchor | null>(null);
  const [menuFor, setMenuFor] = useState<ChatMessage | null>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recordStart = useRef(0);
  /** Our claim on the microphone's audio session (Speak a note shares it). */
  const micClaim = useRef(0);
  const list = useRef<FlatList<ChatMessage>>(null);
  const api = accountApi(accountId);

  // A different note, or closing: start clean.
  useEffect(() => {
    setText("");
    setEditing(null);
    setDraft(null);
    setQuote(null);
  }, [noteId, visible]);

  useEffect(() => {
    if (messages.length) setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
  }, [messages.length]);

  const composer = { text, draft, editing, sending, uploading, recording };

  const submit = async () => {
    if (!canSubmit(composer)) return;
    const value = text.trim();
    if (editing) {
      const bad = textError(value);
      if (bad) return showAlert("Couldn't save the edit", bad);
      setSending(true);
      const r = await api.chat.edit(editing.id, value);
      setSending(false);
      if (!r.ok) return showAlert("Couldn't save the edit", chatErrorText(r, "Couldn't edit the message"));
      setText("");
      setEditing(null);
      return void reload();
    }
    if (draft) {
      setSending(true);
      setUploading(true);
      const r = await sendAttachment(api, noteId, draft, value);
      setUploading(false);
      setSending(false);
      if (!r.ok) return showAlert("Couldn't send the attachment", r.error); // the draft stays, to retry
      haptics.tap();
      setText("");
      setDraft(null);
      setQuote(null);
      return void reload();
    }
    const bad = textError(value);
    if (bad) return showAlert("Couldn't send the message", bad);
    setSending(true);
    const r = await api.chat.send(noteId, value, quote);
    setSending(false);
    if (!r.ok) return showAlert("Couldn't send the message", chatErrorText(r, "Couldn't send the message"));
    haptics.tap();
    setText("");
    setQuote(null);
    void reload();
  };

  const pickPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1, allowsMultipleSelection: false });
    if (r.canceled || !r.assets?.[0]) return;
    try {
      setDraft(await photoDraft(r.assets[0]));
    } catch {
      showAlert("That photo can't be sent", "Try another one.");
    }
  };

  const startRecording = async () => {
    const p = await requestRecordingPermissionsAsync();
    if (!p.granted) return showAlert("Couldn't access the microphone", "Allow JustNoted to use the microphone in your phone's settings.");
    const claim = (micClaim.current = micAudio.acquire());
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      recordStart.current = Date.now();
      setRecording(true);
      haptics.select();
    } catch {
      if (micAudio.holds(claim)) void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      showAlert("Couldn't access the microphone");
    }
  };

  const stopRecording = async () => {
    try {
      await recorder.stop();
    } catch {}
    setRecording(false);
    if (micAudio.holds(micClaim.current)) await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    const uri = recorder.uri;
    if (!uri) return;
    const size = await fileSize(uri);
    if (size > 0) setDraft({ uri, kind: "audio", mime: RECORDING_MIME, size, durationMs: Date.now() - recordStart.current });
  };

  const takeQuote = async () => {
    const a = liveNote ? await captureAnchor(noteId) : null;
    if (a) {
      haptics.select();
      setQuote(a);
    } else showAlert("Quote", "Select some text in the note first, then quote it.");
  };

  const goToQuote = async (a: ChatAnchor) => {
    onClose();
    // Let the sheet close so the note is on screen.
    await new Promise((r) => setTimeout(r, 300));
    const ok = liveNote ? await showAnchor(noteId, a) : false;
    if (!ok) showAlert("Quote", "The quoted text has changed or isn't open here.");
  };

  const remove = async (m: ChatMessage) => {
    setMenuFor(null);
    const ok = await confirm({ title: "Delete message", message: "Delete this message? It'll show as “Message deleted” for everyone.", confirmLabel: "Delete", destructive: true });
    if (!ok) return;
    const r = await api.chat.remove(m.id);
    if (!r.ok) showAlert("Couldn't delete the message", chatErrorText(r, "Couldn't delete the message"));
    else void reload();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <Animated.View style={[s.screen, { paddingTop: insets.top }, bottomStyle]}>
        <View style={s.header}>
          <Text style={s.heading} accessibilityRole="header">
            Chat
          </Text>
          <Pressable onPress={onClose} hitSlop={10} style={s.iconBtn} accessibilityRole="button" accessibilityLabel="Close chat">
            <IconX size={22} color={theme.colors.ink3} />
          </Pressable>
        </View>

        {loading && !messages.length ? (
          <View style={s.center}>
            <ActivityIndicator color={theme.colors.accentText} />
          </View>
        ) : error && !messages.length ? (
          <View style={s.center}>
            <Text style={s.emptyText}>{error}</Text>
          </View>
        ) : (
          <FlatList
            ref={list}
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={messages.length ? { paddingVertical: theme.space.sm } : { flexGrow: 1 }}
            ListEmptyComponent={
              <View style={s.center}>
                <Text style={s.emptyTitle}>No messages yet</Text>
                <Text style={s.emptyText}>Say something to the people this note is shared with.</Text>
              </View>
            }
            renderItem={({ item }) => (
              <MessageRow
                m={item}
                accountId={accountId}
                onQuote={goToQuote}
                onLongPress={item.isOwn && !item.isDeleted ? () => (haptics.select(), setMenuFor(item)) : undefined}
              />
            )}
          />
        )}

        {canSend ? (
          <View style={s.composer}>
            {editing ? (
              <View style={s.bar}>
                <Text style={s.barText}>Editing message</Text>
                <Pressable onPress={() => (setEditing(null), setText(""))} hitSlop={8} accessibilityRole="button">
                  <Text style={s.barAction}>Cancel</Text>
                </Pressable>
              </View>
            ) : null}
            {quote && !editing ? (
              <View style={s.quoteDraft}>
                <IconQuote size={13} color={theme.colors.ink4} />
                <Text style={s.quoteDraftText} numberOfLines={2}>
                  {quoteText(quote)}
                </Text>
                <Pressable onPress={() => setQuote(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove quote">
                  <IconX size={15} color={theme.colors.ink4} />
                </Pressable>
              </View>
            ) : null}
            {draft && !editing ? (
              <View style={s.draft}>
                {draft.kind === "audio" ? (
                  <AudioPlayer uri={draft.uri} label={durationLabel(draft.durationMs)} />
                ) : (
                  <>
                    <Image source={{ uri: draft.uri }} style={s.draftThumb} contentFit="cover" accessibilityLabel="Attachment preview" />
                    <Text style={s.draftText}>{draft.kind === "gif" ? "GIF" : "Image"} ready to send</Text>
                  </>
                )}
                <Pressable
                  onPress={() => setDraft(null)}
                  disabled={sending}
                  hitSlop={8}
                  style={s.iconBtn}
                  accessibilityRole="button"
                  accessibilityLabel={draft.kind === "audio" ? "Delete recording" : "Remove attachment"}
                >
                  <IconTrash size={18} color={theme.colors.ink4} />
                </Pressable>
              </View>
            ) : null}
            <TextInput
              value={text}
              onChangeText={setText}
              multiline
              editable={!uploading && !recording}
              placeholder={composerPlaceholder(composer)}
              placeholderTextColor={theme.colors.ink5}
              style={s.input}
              accessibilityLabel="Message"
              maxLength={4000}
            />
            <View style={s.tools}>
              {!editing ? (
                <>
                  <Pressable onPress={takeQuote} disabled={uploading || recording} style={s.tool} accessibilityRole="button" accessibilityLabel="Quote selected text from the note">
                    <IconQuote size={20} color={theme.colors.ink3} />
                  </Pressable>
                  <Pressable onPress={pickPhoto} disabled={uploading || recording} style={s.tool} accessibilityRole="button" accessibilityLabel="Attach a photo or GIF">
                    <IconPaperclip size={20} color={theme.colors.ink3} />
                  </Pressable>
                  <Pressable
                    onPress={recording ? stopRecording : startRecording}
                    disabled={uploading}
                    style={[s.tool, recording && s.toolRecording]}
                    accessibilityRole="button"
                    accessibilityLabel={recording ? "Stop recording" : "Record audio"}
                  >
                    {recording ? <IconPlayerStopFilled size={18} color={theme.colors.dangerStrong} /> : <IconMicrophone size={20} color={theme.colors.ink3} />}
                  </Pressable>
                </>
              ) : null}
              <View style={{ flex: 1 }} />
              <Pressable
                onPress={submit}
                disabled={!canSubmit(composer)}
                style={[s.send, !canSubmit(composer) && { opacity: 0.4 }]}
                accessibilityRole="button"
                accessibilityLabel={editing ? "Save edit" : "Send message"}
              >
                {sending ? <ActivityIndicator size="small" color={theme.colors.accentOnFill} /> : <IconSend size={18} color={theme.colors.accentOnFill} />}
              </Pressable>
            </View>
          </View>
        ) : !loading ? (
          <View style={s.readOnly}>
            <IconLock size={14} color={theme.colors.ink4} />
            <Text style={s.readOnlyText}>Chat is read-only.</Text>
          </View>
        ) : null}

        <BottomSheet visible={!!menuFor} onClose={() => setMenuFor(null)} accessibilityLabel="Message actions">
          {menuFor ? (
            <>
              {canSend ? (
                <Pressable
                  onPress={() => {
                    setEditing(menuFor);
                    setText(menuFor.body ?? "");
                    setDraft(null);
                    setMenuFor(null);
                  }}
                  style={s.menuItem}
                  accessibilityRole="button"
                >
                  <IconPencil size={20} color={theme.colors.ink3} />
                  <Text style={s.menuText}>Edit message</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => remove(menuFor)} style={s.menuItem} accessibilityRole="button">
                <IconTrash size={20} color={theme.colors.dangerStrong} />
                <Text style={[s.menuText, { color: theme.colors.dangerStrong }]}>Delete message</Text>
              </Pressable>
            </>
          ) : null}
        </BottomSheet>
      </Animated.View>
    </Modal>
  );
}

function Avatar({ m, size }: { m: ChatMessage; size: number }) {
  const theme = useTheme();
  const [failed, setFailed] = useState(false);
  if (m.authorAvatar && !failed) {
    return <Image source={{ uri: m.authorAvatar }} style={{ width: size, height: size, borderRadius: size / 2 }} onError={() => setFailed(true)} />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: m.authorId ? colorForUser(m.authorId) : theme.colors.raisedSoft }}>
      <Text style={{ color: "#fff", fontWeight: "700", fontSize: size * 0.45 }}>{(m.authorName || "?").slice(0, 1).toUpperCase()}</Text>
    </View>
  );
}

function MessageRow({ m, accountId, onQuote, onLongPress }: { m: ChatMessage; accountId: string; onQuote: (a: ChatAnchor) => void; onLongPress?: () => void }) {
  const theme = useTheme();
  const s = styles(theme);
  if (m.isDeleted) {
    return (
      <View style={s.deleted}>
        <IconTrash size={12} color={theme.colors.ink5} />
        <Text style={s.deletedText}>Message deleted</Text>
      </View>
    );
  }
  return (
    <Pressable onLongPress={onLongPress} delayLongPress={350} style={s.msg} accessibilityHint={onLongPress ? "Long press to edit or delete" : undefined}>
      <Avatar m={m} size={28} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={s.msgHead}>
          <Text style={s.author} numberOfLines={1}>
            {m.authorName}
          </Text>
          <Text style={s.time}>{messageTime(m.createdAt)}</Text>
          {m.isEdited ? <Text style={s.time}>(edited)</Text> : null}
        </View>
        {m.anchor ? (
          <Pressable onPress={() => onQuote(m.anchor!)} style={s.quote} accessibilityRole="button" accessibilityLabel={`Quote: ${m.anchor.quote}. Jump to the quoted text`}>
            <IconQuote size={12} color={theme.colors.ink5} />
            <Text style={s.quoteText} numberOfLines={2}>
              {quoteText(m.anchor)}
            </Text>
          </Pressable>
        ) : null}
        {m.body ? (
          <Text style={s.body} selectable>
            {m.body}
          </Text>
        ) : null}
        {m.hasMedia ? <Attachment messageId={m.id} kind={m.kind} accountId={accountId} /> : null}
      </View>
    </Pressable>
  );
}

/** A message's photo or voice message: a short-lived URL, refreshed before it expires (the web's MediaAttachment). */
function Attachment({ messageId, kind, accountId }: { messageId: string; kind: ChatMessage["kind"]; accountId: string }) {
  const theme = useTheme();
  const s = styles(theme);
  const [url, setUrl] = useState<string | null>(null);
  const [ratio, setRatio] = useState(4 / 3);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      const r = await accountApi(accountId).chat.mediaUrl(messageId);
      if (!alive || !r.ok || !r.url) return;
      setUrl(r.url);
      timer = setTimeout(load, Math.max(30, (r.expiresInSeconds ?? 600) - 30) * 1000);
    };
    void load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [messageId, accountId]);
  if (!url) return <View style={s.mediaLoading} />;
  if (kind === "audio") return <AudioPlayer uri={url} />;
  return (
    <Image
      source={{ uri: url, cacheKey: `chat:${messageId}` }}
      style={[s.media, { aspectRatio: ratio }]}
      contentFit="contain"
      onLoad={(e) => e.source.width && e.source.height && setRatio(e.source.width / e.source.height)}
      accessibilityLabel="Attachment"
    />
  );
}

/** Play / pause with the time (a voice message, or the recording before it's sent). */
function AudioPlayer({ uri, label }: { uri: string; label?: string }) {
  const theme = useTheme();
  const s = styles(theme);
  const player = useAudioPlayer(uri);
  const st = useAudioPlayerStatus(player);
  const playing = st.playing;
  const toggle = () => {
    if (playing) player.pause();
    else {
      if (st.didJustFinish || (st.duration && st.currentTime >= st.duration - 0.05)) void player.seekTo(0);
      void setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
      player.play();
    }
  };
  const shown = st.duration ? `${durationLabel(st.currentTime * 1000)} / ${durationLabel(st.duration * 1000)}` : (label ?? "");
  return (
    <View style={s.audio}>
      <Pressable onPress={toggle} style={s.audioBtn} accessibilityRole="button" accessibilityLabel={playing ? "Pause" : "Play voice message"}>
        {playing ? <IconPlayerPauseFilled size={16} color={theme.colors.accentOnFill} /> : <IconPlayerPlayFilled size={16} color={theme.colors.accentOnFill} />}
      </Pressable>
      <Text style={s.audioText}>{shown}</Text>
    </View>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, height: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    heading: { flex: 1, color: colors.ink, fontSize: type.title, fontWeight: "700" },
    iconBtn: { padding: space.xs },
    center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: space.xl, gap: space.xs },
    emptyTitle: { color: colors.ink3, fontSize: type.body },
    emptyText: { color: colors.ink4, fontSize: type.meta, textAlign: "center" },
    msg: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
    msgHead: { flexDirection: "row", alignItems: "baseline", gap: 6 },
    author: { color: colors.ink, fontSize: type.label, fontWeight: "600", flexShrink: 1 },
    time: { color: colors.ink5, fontSize: type.meta },
    body: { color: colors.ink2, fontSize: type.body, lineHeight: 21 },
    quote: { flexDirection: "row", gap: 6, paddingLeft: space.sm, marginVertical: 4, borderLeftWidth: 2, borderLeftColor: colors.accentFill },
    quoteText: { flex: 1, color: colors.ink4, fontSize: type.meta, fontStyle: "italic" },
    deleted: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.lg, paddingVertical: 6 },
    deletedText: { color: colors.ink5, fontSize: type.meta, fontStyle: "italic" },
    media: { width: "100%", maxWidth: 280, maxHeight: 300, marginTop: 4, borderRadius: radius.md, backgroundColor: colors.raisedSoft },
    mediaLoading: { width: 160, height: 64, marginTop: 4, borderRadius: radius.md, backgroundColor: colors.raisedSoft },
    audio: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: 4, flexShrink: 1 },
    audioBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentFill },
    audioText: { color: colors.ink3, fontSize: type.meta, fontVariant: ["tabular-nums"] },
    composer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline, padding: space.sm, gap: space.xs },
    bar: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: space.xs },
    barText: { color: colors.ink4, fontSize: type.meta },
    barAction: { color: colors.accentText, fontSize: type.meta, fontWeight: "600" },
    quoteDraft: { flexDirection: "row", alignItems: "flex-start", gap: 6, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.raisedSoft, borderLeftWidth: 2, borderLeftColor: colors.accentFill },
    quoteDraftText: { flex: 1, color: colors.ink3, fontSize: type.meta, fontStyle: "italic" },
    draft: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.raisedSoft },
    draftThumb: { width: 52, height: 52, borderRadius: radius.sm },
    draftText: { flex: 1, color: colors.ink3, fontSize: type.meta },
    input: {
      maxHeight: 130,
      minHeight: 40,
      color: colors.ink,
      fontSize: type.body,
      paddingHorizontal: space.md,
      paddingTop: 10,
      paddingBottom: 10,
      borderRadius: radius.md,
      backgroundColor: colors.raisedSoft,
    },
    tools: { flexDirection: "row", alignItems: "center", gap: space.xs },
    tool: { width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
    toolRecording: { backgroundColor: colors.raisedSoft },
    send: { width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentFill },
    readOnly: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    readOnlyText: { color: colors.ink4, fontSize: type.meta },
    menuItem: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
    menuText: { color: colors.ink, fontSize: type.body },
  });
