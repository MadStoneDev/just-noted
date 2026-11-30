import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

// Cloudflare Turnstile in a WebView (PLAN.md Q8: Supabase captcha protection is
// on, so signInWithOtp needs a captcha token, as on the website).
//
// The page is loaded with `baseUrl` set to the website's origin so Turnstile
// sees a hostname the site key allows. Tokens are single-use: remount with a
// new `key` after each send to get a fresh one.

interface Props {
  siteKey: string;
  baseUrl: string;
  theme: "light" | "dark";
  onToken: (token: string) => void;
  onExpire: () => void;
  onError: () => void;
}

function html(siteKey: string, theme: string): string {
  // siteKey/theme come from build config, not user input; JSON.stringify
  // still keeps them from breaking out of the script.
  return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>html,body{margin:0;padding:0;background:transparent;display:flex;justify-content:center}</style>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=jnReady&render=explicit" async defer></script>
</head><body><div id="w"></div><script>
function send(m){window.ReactNativeWebView.postMessage(JSON.stringify(m));}
function jnReady(){
  turnstile.render("#w",{
    sitekey:${JSON.stringify(siteKey)},
    theme:${JSON.stringify(theme)},
    callback:function(t){send({type:"token",token:t});},
    "expired-callback":function(){send({type:"expired"});},
    "error-callback":function(){send({type:"error"});}
  });
}
</script></body></html>`;
}

export function Turnstile({ siteKey, baseUrl, theme, onToken, onExpire, onError }: Props) {
  const source = useMemo(() => ({ html: html(siteKey, theme), baseUrl }), [siteKey, theme, baseUrl]);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: { type?: string; token?: string };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === "token" && typeof msg.token === "string") onToken(msg.token);
    else if (msg.type === "expired") onExpire();
    else if (msg.type === "error") onError();
  };

  return (
    <View style={styles.box}>
      <WebView
        source={source}
        originWhitelist={["*"]}
        onMessage={onMessage}
        javaScriptEnabled
        scrollEnabled={false}
        style={styles.web}
        // The widget only needs Cloudflare; anything else (a link in the
        // widget's footer) opens nowhere rather than inside the sign-in screen.
        onShouldStartLoadWithRequest={(req) =>
          req.url === "about:blank" ||
          req.url.startsWith(baseUrl) ||
          req.url.startsWith("https://challenges.cloudflare.com/")
        }
        onError={onError}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 72, width: "100%", overflow: "hidden" },
  web: { backgroundColor: "transparent" },
});
