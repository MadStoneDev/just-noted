import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { Session } from "@supabase/supabase-js";
import { SafeAreaView } from "react-native-safe-area-context";
import { BackendBadge } from "@/components/backend-badge";
import { Turnstile } from "@/components/turnstile";
import { env } from "@/lib/env";
import { otpErrorMessage } from "@/lib/otp-errors";
import { requestReviewSession } from "@/lib/review-sign-in";
import { ACCOUNTS_FULL_MESSAGE } from "@/lib/accounts";
import { useAuth } from "@/lib/auth";
import { accounts as registry, createSignInClient } from "@/lib/supabase";
import { useTheme, type Theme } from "@/theme";
import { useNotes } from "@/sync/notes-provider";

// Email OTP, 6-digit code only (PLAN.md §4): same signInWithOtp / verifyOtp
// calls as src/app/get-access/actions.ts, without emailRedirectTo, so no
// universal-link setup is needed. The code is verified on a sign-in-only
// client; the new session then becomes that account's own (lib/supabase.ts)
// and the account is added to the phone (up to five) and made active. Signing
// in to an account that is already on the phone, or that signed out with
// notes parked here, brings it back with its notes and its queued edits.

const RESEND_SECONDS = 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function SignIn() {
  const theme = useTheme();
  const s = styles(theme);
  const needsCaptcha = env.turnstileSiteKey.length > 0;

  const [step, setStep] = useState<"email" | "code">("email");
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(typeof params.email === "string" ? params.email : "");
  const [code, setCode] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaKey, setCaptchaKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  // Store reviewers type a fixed review code instead (lib/review-sign-in.ts).
  const [reviewMode, setReviewMode] = useState(false);
  const [reviewCode, setReviewCode] = useState("");
  const auth = useAuth();
  const notes = useNotes();
  const [supabase] = useState(createSignInClient);
  const full = !registry.canAdd();

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  const freshCaptcha = () => {
    setCaptchaToken("");
    setCaptchaKey((k) => k + 1);
  };

  const sendCode = async () => {
    const address = email.trim().toLowerCase();
    if (!EMAIL_RE.test(address)) return setError("Please enter a valid email address.");
    if (needsCaptcha && !captchaToken) return setError("Please complete the verification below.");
    const known = registry.state().accounts.some((a) => a.email.toLowerCase() === address);
    if (full && !known) return setError(ACCOUNTS_FULL_MESSAGE);
    setError(null);
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithOtp({
      email: address,
      options: { shouldCreateUser: true, ...(captchaToken ? { captchaToken } : {}) },
    });
    setBusy(false);
    freshCaptcha(); // single-use either way
    if (err) return setError(otpErrorMessage(err.message, "send"));
    setEmail(address);
    setCode("");
    setStep("code");
    setCountdown(RESEND_SECONDS);
  };

  const verify = async (token: string) => {
    if (busy) return;
    setError(null);
    setBusy(true);
    const { data, error: err } = await supabase.auth.verifyOtp({ email, token, type: "email" });
    if (err || !data.session) {
      setBusy(false);
      setCode("");
      setError(otpErrorMessage(err?.message ?? "No session", "verify"));
      return;
    }
    await finish({ session: data.session });
  };

  const verifyReview = async () => {
    if (busy || !reviewCode.trim()) return;
    setError(null);
    setBusy(true);
    const r = await requestReviewSession(env.apiUrl, email, reviewCode);
    if (!r.ok) {
      setBusy(false);
      setError(r.error);
      return;
    }
    const { data, error: err } = await supabase.auth.setSession({ access_token: r.accessToken, refresh_token: r.refreshToken });
    if (err || !data.session) {
      setBusy(false);
      setError("Verification failed. Please try again.");
      return;
    }
    await finish({ session: data.session });
  };

  // A verified session (emailed code or review code): add the account and leave.
  const finish = async (data: { session: Session }) => {
    // Another account is active: hand over its last keystrokes and send what
    // can be sent first (as a switch does), and show "Switching to …" until
    // the new account's notes are there.
    const known = auth.accounts.accounts.some((a) => a.id === data.session.user.id);
    if (auth.activeId && auth.activeId !== data.session.user.id && (known || registry.canAdd())) {
      notes.beginSwitch(data.session.user.id);
      await notes.prepareAccountChange();
    }
    const added = await auth.addSession(data.session);
    setBusy(false);
    if (!added.ok) {
      setCode("");
      setError(added.error);
      return;
    }
    // Signed in: back to the notes (this screen is a modal over them).
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const onCodeChange = (v: string) => {
    const digits = v.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (digits.length === 6) verify(digits);
  };

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityRole="button" hitSlop={8} style={s.close}>
            <Text style={s.closeText}>Not now</Text>
          </Pressable>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={s.brand}>JustNoted</Text>
            <BackendBadge />
          </View>

          {step === "email" ? (
            <>
              <Text style={s.heading}>{auth.activeId ? "Add an account" : "Sign in"}</Text>
              <Text style={s.sub}>We'll email you a 6-digit code. No password needed.</Text>
              <TextInput
                style={s.input}
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={theme.colors.ink5}
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="send"
                onSubmitEditing={sendCode}
                editable={!busy}
                accessibilityLabel="Email address"
              />
            </>
          ) : (
            <>
              <Text style={s.heading}>Check your email</Text>
              <Text style={s.sub}>Enter the 6-digit code we sent to {email}.</Text>
              <TextInput
                autoFocus
                style={[s.input, s.codeInput]}
                value={code}
                onChangeText={onCodeChange}
                placeholder="000000"
                placeholderTextColor={theme.colors.ink6}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={6}
                editable={!busy}
                accessibilityLabel="6-digit code"
              />
            </>
          )}

          {error ? <Text style={s.error}>{error}</Text> : null}

          {needsCaptcha && (step === "email" || countdown === 0) ? (
            <Turnstile
              key={captchaKey}
              siteKey={env.turnstileSiteKey}
              baseUrl={env.turnstileBaseUrl}
              theme={theme.scheme}
              onToken={setCaptchaToken}
              onExpire={() => setCaptchaToken("")}
              onError={() => {
                setCaptchaToken("");
                setError("Verification failed to load. Check your connection and try again.");
              }}
            />
          ) : null}

          {step === "email" ? (
            <PrimaryButton theme={theme} label="Send code" busy={busy} onPress={sendCode} />
          ) : (
            <>
              {reviewMode ? (
                <>
                  <TextInput
                    autoFocus
                    style={s.input}
                    value={reviewCode}
                    onChangeText={setReviewCode}
                    placeholder="Review code"
                    placeholderTextColor={theme.colors.ink5}
                    autoCapitalize="none"
                    autoComplete="off"
                    autoCorrect={false}
                    returnKeyType="done"
                    onSubmitEditing={verifyReview}
                    editable={!busy}
                    accessibilityLabel="Review code"
                  />
                  <PrimaryButton
                    theme={theme}
                    label="Sign in with review code"
                    busy={busy}
                    disabled={!reviewCode.trim()}
                    onPress={verifyReview}
                  />
                </>
              ) : (
                <PrimaryButton
                  theme={theme}
                  label="Verify"
                  busy={busy}
                  disabled={code.length !== 6}
                  onPress={() => verify(code)}
                />
              )}
              {!reviewMode ? (
                <Pressable
                  onPress={() => {
                    setReviewMode(true);
                    setError(null);
                  }}
                  disabled={busy}
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <Text style={[s.link, { textAlign: "center" }]}>Have a review code?</Text>
                </Pressable>
              ) : null}
              <View style={s.links}>
                <Pressable onPress={sendCode} disabled={countdown > 0 || busy} hitSlop={8}>
                  <Text style={[s.link, (countdown > 0 || busy) && s.linkDisabled]}>
                    {countdown > 0 ? `Resend code in ${countdown}s` : "Resend code"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setStep("email");
                    setError(null);
                    setCode("");
                    setReviewMode(false);
                    setReviewCode("");
                  }}
                  hitSlop={8}
                >
                  <Text style={s.link}>Use a different email</Text>
                </Pressable>
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function PrimaryButton({
  theme,
  label,
  busy,
  disabled,
  onPress,
}: {
  theme: Theme;
  label: string;
  busy: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const s = styles(theme);
  const off = busy || disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [s.button, off && s.buttonDisabled, pressed && !off && s.buttonPressed]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy }}
    >
      {busy ? <ActivityIndicator color={theme.colors.accentOnFill} /> : <Text style={s.buttonText}>{label}</Text>}
    </Pressable>
  );
}

const styles = ({ colors, type, space, radius }: Theme) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.canvas },
    container: { flexGrow: 1, justifyContent: "center", padding: space.xl, gap: space.lg },
    close: { alignSelf: "flex-end" },
    closeText: { color: colors.ink3, fontSize: type.body },
    brand: { color: colors.accentText, fontSize: type.title, fontWeight: "700", letterSpacing: 0.3 },
    heading: { color: colors.ink, fontSize: type.display, fontWeight: "700" },
    sub: { color: colors.ink3, fontSize: type.body, lineHeight: 22 },
    input: {
      borderWidth: 1,
      borderColor: colors.borderControl,
      backgroundColor: colors.raised,
      color: colors.ink,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.md,
      fontSize: type.body + 1,
    },
    codeInput: { fontSize: type.heading + 4, letterSpacing: 8, textAlign: "center", fontVariant: ["tabular-nums"] },
    error: {
      color: colors.dangerStrong,
      backgroundColor: colors.dangerTint,
      borderColor: colors.dangerTintBorder,
      borderWidth: 1,
      borderRadius: radius.sm,
      padding: space.md,
      fontSize: type.meta + 1,
    },
    button: {
      backgroundColor: colors.accentFill,
      borderRadius: radius.md,
      paddingVertical: space.md + 2,
      alignItems: "center",
    },
    buttonPressed: { opacity: 0.85 },
    buttonDisabled: { opacity: 0.5 },
    buttonText: { color: colors.accentOnFill, fontSize: type.body + 1, fontWeight: "600" },
    links: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: space.md },
    link: { color: colors.accentText, fontSize: type.meta + 1 },
    linkDisabled: { color: colors.ink5 },
  });
