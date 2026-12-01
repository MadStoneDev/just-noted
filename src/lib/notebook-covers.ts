import { CoverType } from "@/types/notebook";
import { NOTEBOOK_COVER_COLOURS } from "@justnoted/core/notebook-tree";

// Predefined solid colors for notebook covers: one list, shared with the app
// (packages/core NOTEBOOK_COVER_COLOURS), in the picker's order.
export const COVER_COLORS: string[] = NOTEBOOK_COVER_COLOURS.map((c) => c.hex);

// Predefined gradients for notebook covers
export const COVER_GRADIENTS = [
  { name: "sunset", value: "linear-gradient(135deg, #f97316, #ec4899)" },
  { name: "ocean", value: "linear-gradient(135deg, #3b82f6, #14b8a6)" },
  { name: "forest", value: "linear-gradient(135deg, #22c55e, #14b8a6)" },
  { name: "twilight", value: "linear-gradient(135deg, #8b5cf6, #ec4899)" },
  { name: "sunrise", value: "linear-gradient(135deg, #eab308, #f97316)" },
  { name: "midnight", value: "linear-gradient(135deg, #1f2937, #4b5563)" },
  { name: "berry", value: "linear-gradient(135deg, #ec4899, #8b5cf6)" },
  { name: "mint", value: "linear-gradient(135deg, #14b8a6, #22c55e)" },
  { name: "fire", value: "linear-gradient(135deg, #ef4444, #f97316)" },
  { name: "ice", value: "linear-gradient(135deg, #3b82f6, #8b5cf6)" },
  { name: "earth", value: "linear-gradient(135deg, #78716c, #57534e)" },
  { name: "aurora", value: "linear-gradient(135deg, #22c55e, #8b5cf6)" },
];

// Stock photos/images for notebook covers (in public/covers/)
export const COVER_PHOTOS = [
  { name: "mountains", path: "/covers/mountains.jpg" },
  { name: "forest", path: "/covers/forest.jpg" },
  { name: "ocean", path: "/covers/ocean.jpg" },
  { name: "stars", path: "/covers/stars.jpg" },
  // { name: "books", path: "/covers/books.jpg" },
  { name: "desk", path: "/covers/desk.jpg" },
  { name: "coffee", path: "/covers/coffee.jpg" },
];

// Default cover values
export const DEFAULT_COVER_TYPE: CoverType = "color";
export const DEFAULT_COVER_VALUE = "#6366f1"; // Indigo

// Helper to get CSS background style from cover type and value
// Photos get a faded/muted treatment so they're not too loud
export function getCoverStyle(
  coverType: CoverType,
  coverValue: string,
  options?: { faded?: boolean },
): React.CSSProperties {
  const applyFade = options?.faded !== false; // Default to faded for photos

  switch (coverType) {
    case "color":
      // A chosen flat colour renders as a subtle same-hue gradient (design call).
      return {
        background: `linear-gradient(150deg, color-mix(in srgb, ${coverValue} 78%, #000), ${coverValue})`,
      };
    case "gradient":
      return { background: coverValue };
    case "photo":
    case "custom":
      return {
        backgroundImage: `url(${coverValue})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        // Apply faded/muted effect - slightly darkened and desaturated
        // filter: applyFade ? "brightness(0.75) saturate(0.85)" : undefined,
      };
    default:
      return { backgroundColor: DEFAULT_COVER_VALUE };
  }
}

// Get cover style with overlay for text readability
export function getCoverStyleWithOverlay(
  coverType: CoverType,
  coverValue: string,
): { container: React.CSSProperties; overlay: React.CSSProperties } {
  const baseStyle = getCoverStyle(coverType, coverValue, { faded: true });

  return {
    container: {
      ...baseStyle,
      position: "relative",
    },
    overlay: {
      position: "absolute",
      inset: 0,
      background: coverType === "photo" || coverType === "custom"
        ? "linear-gradient(to top, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.1) 50%, rgba(0,0,0,0.05) 100%)"
        : "transparent",
    },
  };
}

// Helper to get a preview color from any cover type (for indicators/dots)
// Note: For photos, this returns a fallback gray. Use getCoverPreviewStyle for photo thumbnails.
export function getCoverPreviewColor(
  coverType: CoverType,
  coverValue: string,
): string {
  switch (coverType) {
    case "color":
      return coverValue;
    case "gradient":
      // Extract first color from gradient
      const match = coverValue.match(/#[a-fA-F0-9]{6}/);
      return match ? match[0] : DEFAULT_COVER_VALUE;
    case "photo":
    case "custom":
      // Return a neutral color for photos (fallback only)
      return "#6b7280";
    default:
      return DEFAULT_COVER_VALUE;
  }
}

// Helper to get preview styles for notebook marker/indicator
// Returns styles that can show photos as mini thumbnails
export function getCoverPreviewStyle(
  coverType: CoverType,
  coverValue: string,
): React.CSSProperties {
  switch (coverType) {
    case "color":
      // A chosen flat colour renders as a subtle same-hue gradient (design call).
      return {
        background: `linear-gradient(150deg, color-mix(in srgb, ${coverValue} 78%, #000), ${coverValue})`,
      };
    case "gradient":
      return { background: coverValue };
    case "photo":
    case "custom":
      return {
        backgroundImage: `url(${coverValue})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
      };
    default:
      return { backgroundColor: DEFAULT_COVER_VALUE };
  }
}

// Validate cover type
export function isValidCoverType(type: string): type is CoverType {
  return ["color", "gradient", "photo", "custom"].includes(type);
}

// Validate cover value based on type
export function isValidCoverValue(type: CoverType, value: string): boolean {
  if (!value) return false;

  switch (type) {
    case "color":
      return /^#[a-fA-F0-9]{6}$/.test(value);
    case "gradient":
      return value.startsWith("linear-gradient");
    case "photo":
      return value.startsWith("/covers/") && (value.endsWith(".jpg") || value.endsWith(".svg"));
    case "custom":
      return value.startsWith("http") || value.startsWith("/");
    default:
      return false;
  }
}
