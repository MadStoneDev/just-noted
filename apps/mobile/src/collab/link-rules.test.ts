import { describe, expect, it } from "vitest";
import { dateKey, expiryLabel, hideNameDisabled, linkDraftFrom, linkSaveInput, pickerDate, viewsLabel } from "./link-rules";

const base = { linkPermission: "view" as const, isAnonymous: false, hasPassword: false, expiresAt: null };

describe("share link settings", () => {
  it("start from the server's state, as the web's sheet does", () => {
    expect(linkDraftFrom({ ...base, hasPassword: true, expiresAt: "2027-01-31T00:00:00.000Z", isAnonymous: true })).toEqual({
      linkPermission: "view",
      isAnonymous: true,
      usePassword: true,
      password: "",
      useExpiry: true,
      expiryDate: "2027-01-31",
    });
    expect(linkDraftFrom({ ...base, linkPermission: "off" }).linkPermission).toBe("off");
  });

  it("never sends the password unless it changes; off removes it", () => {
    const d = linkDraftFrom({ ...base, hasPassword: true });
    expect("password" in linkSaveInput(d)).toBe(false); // on, nothing typed: keep
    expect(linkSaveInput({ ...d, password: "s3cret" }).password).toBe("s3cret");
    expect(linkSaveInput({ ...d, usePassword: false }).password).toBeNull();
  });

  it("expiry is the start of the picked day (UTC), as the web's date field; off means never", () => {
    const d = { ...linkDraftFrom(base), useExpiry: true, expiryDate: "2027-01-31" };
    expect(linkSaveInput(d).expiresAt).toBe("2027-01-31T00:00:00.000Z");
    expect(linkSaveInput({ ...d, useExpiry: false }).expiresAt).toBeNull();
    expect(linkSaveInput({ ...d, expiryDate: "" }).expiresAt).toBeNull();
  });

  it("a Can edit link always shows the owner's name", () => {
    expect(hideNameDisabled("edit")).toBe(true);
    expect(hideNameDisabled("view")).toBe(false);
    expect(linkSaveInput({ ...linkDraftFrom(base), linkPermission: "edit", isAnonymous: true }).isAnonymous).toBe(false);
    expect(linkSaveInput({ ...linkDraftFrom(base), isAnonymous: true }).isAnonymous).toBe(true);
  });

  it("dates round-trip through the picker without slipping a day", () => {
    expect(dateKey(pickerDate("2027-03-01"))).toBe("2027-03-01");
    expect(dateKey(pickerDate("", new Date(2026, 11, 3, 23)))).toBe("2026-12-10");
    expect(expiryLabel("2027-01-31", new Date("2026-12-03"))).toBe("31 Jan 2027");
    expect(expiryLabel("2026-12-01", new Date("2026-12-03"))).toBe("1 Dec 2026 (expired)");
    expect(viewsLabel(1)).toBe("1 view");
    expect(viewsLabel(undefined)).toBe("0 views");
  });
});
