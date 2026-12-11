// A notebook's cover, drawn as the web draws it (core coverPaint): a colour as
// a subtle same-hue gradient, one of the gradients, or a photo (stock or
// uploaded, cached by expo-image). Children are laid over it (a lock badge, a name).
import { coverPaint } from "@justnoted/core";
import { Image } from "expo-image";
import { useId, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { env } from "@/lib/env";

/** A CSS gradient angle as SVG gradient end points (objectBoundingBox). */
export function gradientVector(angleDeg: number): { x1: number; y1: number; x2: number; y2: number } {
  const a = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(a) / 2;
  const dy = -Math.cos(a) / 2;
  return { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy };
}

export function NotebookCover({
  notebook,
  style,
  children,
  fade,
}: {
  notebook: { coverType?: string | null; coverValue?: string | null };
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** A dark fade at the bottom, for a name written over the cover. */
  fade?: boolean;
}) {
  const paint = coverPaint(notebook, env.webUrl);
  const gid = `g${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const fid = `${gid}f`;
  return (
    <View style={[{ overflow: "hidden" }, style]}>
      {paint.kind === "image" ? (
        <Image source={{ uri: paint.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} cachePolicy="memory-disk" accessibilityIgnoresInvertColors />
      ) : (
        // Sized by the style alone, drawn in a unit viewBox: width/height "100%"
        // resolve against the padded content box, which left the gradient short
        // of the card's right and bottom edges by the cover's padding.
        <Svg style={StyleSheet.absoluteFill} viewBox="0 0 1 1" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gid} {...gradientVector(paint.angle)}>
              <Stop offset="0" stopColor={paint.from} />
              <Stop offset="1" stopColor={paint.to} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="1" height="1" fill={`url(#${gid})`} />
        </Svg>
      )}
      {fade ? (
        <Svg style={StyleSheet.absoluteFill} viewBox="0 0 1 1" preserveAspectRatio="none" pointerEvents="none">
          <Defs>
            <LinearGradient id={fid} x1="0" y1="1" x2="0" y2="0">
              <Stop offset="0" stopColor="#000" stopOpacity={0.45} />
              <Stop offset="1" stopColor="#000" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="1" height="1" fill={`url(#${fid})`} />
        </Svg>
      ) : null}
      {children}
    </View>
  );
}
