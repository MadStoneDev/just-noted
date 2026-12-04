import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/lib/auth";
import { NotesProvider } from "@/sync/notes-provider";
import { SharedNotesProvider } from "@/collab/shared-notes";
import { BillingProvider } from "@/billing/billing-provider";
import { DialogHost } from "@/components/dialog";
import { DeletionGate } from "@/components/deletion-gate";
import { useTheme } from "@/theme";
import { initSentry, wrapRoot } from "@/lib/sentry";

initSentry();

// Guests use the app without an account (PLAN.md §4), so the notes screen is
// always there; signing in is a screen on top of it.
function RootStack() {
  const { ready } = useAuth();
  const { colors, scheme } = useTheme();

  if (!ready) {
    // Reading the account list (and moving an older build's session) takes a
    // moment on launch. Only then: switching accounts later never unmounts
    // the notes (or the editor) underneath.
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.canvas }}>
        <ActivityIndicator color={colors.accentText} />
      </View>
    );
  }

  return (
    <NotesProvider>
      <SharedNotesProvider>
      <BillingProvider>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.panel },
          headerTintColor: colors.accentText,
          headerTitleStyle: { color: colors.ink },
          contentStyle: { backgroundColor: colors.canvas },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false, presentation: "modal" }} />
        <Stack.Screen name="settings" options={{ title: "Settings" }} />
        <Stack.Screen name="about" options={{ title: "About" }} />
        <Stack.Screen name="plan" options={{ title: "Plan" }} />
        <Stack.Screen name="scribe" options={{ title: "Scribe", presentation: "modal" }} />
        <Stack.Screen name="trash" options={{ title: "Trash" }} />
        <Stack.Screen name="history" options={{ title: "Version history" }} />
        <Stack.Screen name="accounts" options={{ title: "Accounts" }} />
        <Stack.Screen name="notifications" options={{ title: "Notifications" }} />
        <Stack.Screen name="roadmap" options={{ title: "Roadmap" }} />
        <Stack.Screen name="notebooks" options={{ title: "Notebooks" }} />
        <Stack.Screen name="tags" options={{ title: "Tags" }} />
        <Stack.Screen name="delete-account" options={{ title: "Delete account" }} />
        <Stack.Screen name="licences" options={{ title: "Open-source licences" }} />
      </Stack>
      <DeletionGate />
      <DialogHost />
      </BillingProvider>
      </SharedNotesProvider>
    </NotesProvider>
  );
}

function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <AuthProvider>
            <RootStack />
          </AuthProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default wrapRoot(RootLayout);
