import { describe, expect, it } from "vitest";
import { realtimeEndpoint } from "./collab";

// Android System WebView before Chrome 125 refuses a WebSocket to an http(s)
// URL: live editing never connected on those phones (0.5.7).
describe("realtimeEndpoint", () => {
  it("gives the socket a ws:// or wss:// URL", () => {
    expect(realtimeEndpoint("https://supabase.justnoted.app")).toBe("wss://supabase.justnoted.app/realtime/v1");
    expect(realtimeEndpoint("http://localhost:54321/")).toBe("ws://localhost:54321/realtime/v1");
    expect(realtimeEndpoint("HTTPS://x.test//")).toBe("wss://x.test/realtime/v1");
    expect(realtimeEndpoint("wss://already.test")).toBe("wss://already.test/realtime/v1");
  });
});
