"use client";

/**
 * Overlay layers: where popovers, menus, dialogs and toasts render, and in what
 * order they stack.
 *
 * Every overlay renders through a portal at the document root, so no panel can
 * trap it. A `position: fixed` element is still layered inside its nearest
 * stacking context (an ancestor with z-index, isolation, transform, filter,
 * opacity < 1, contain…). The side panel is one (`isolation: isolate`), so a
 * dialog it rendered in place sat under the note pane at desktop widths.
 *
 * One scale, defined in globals.css (--z-panel … --z-toast):
 *
 *   panel < sticky < popover < modal < toast
 *
 * A popover opened from inside a dialog (a dropdown in a drawer) portals into
 * that dialog's layer (LayerRoot), so it stacks above the dialog it belongs to
 * while popovers in general stay under modals.
 */

import React, { createContext, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  type Placement,
} from "@floating-ui/react";

/** Tailwind classes for each tier (literal strings, so Tailwind generates them). */
export const Z = {
  panel: "z-[var(--z-panel)]",
  sticky: "z-[var(--z-sticky)]",
  popover: "z-[var(--z-popover)]",
  modal: "z-[var(--z-modal)]",
  toast: "z-[var(--z-toast)]",
} as const;

const LayerRootContext = createContext<HTMLElement | null>(null);

/**
 * Makes `node` the portal root for popovers rendered below it in the React
 * tree. Dialogs pass their outermost fixed element (not a transformed or
 * scrolling child, which would offset or clip the popover).
 */
export function LayerRoot({ node, children }: { node: HTMLElement | null; children: React.ReactNode }) {
  return <LayerRootContext.Provider value={node}>{children}</LayerRootContext.Provider>;
}

/** The element popovers portal into: the enclosing dialog's layer, else <body>. */
export function useLayerRoot(): HTMLElement | null {
  const root = useContext(LayerRootContext);
  const [body, setBody] = useState<HTMLElement | null>(null);
  useEffect(() => setBody(document.body), []);
  return root ?? body;
}

/**
 * Renders children at the document root (or the enclosing dialog's layer when
 * `nested`). Dialogs, sheets and toasts use the default, <body>: one dialog
 * opened from another stacks by DOM order at the same tier.
 */
export function LayerPortal({ children, nested = false }: { children: React.ReactNode; nested?: boolean }) {
  const layerRoot = useLayerRoot();
  const [body, setBody] = useState<HTMLElement | null>(null);
  useEffect(() => setBody(document.body), []);
  const target = nested ? layerRoot : body;
  if (!target) return null;
  return createPortal(children, target);
}

/**
 * An anchored popover: positions `floating` next to the reference element and
 * portals it into the current layer root at the popover tier. Use the returned
 * refs for outside-press checks (the popover is no longer inside the trigger's
 * wrapper).
 */
export function useAnchoredPopover(open: boolean, placement: Placement = "bottom-end") {
  const { refs, floatingStyles, isPositioned } = useFloating({
    open,
    placement,
    strategy: "fixed",
    middleware: [offset(4), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  return { refs, floatingStyles, isPositioned };
}

export function AnchoredPopover({
  open,
  anchor: popover,
  className,
  children,
  ...rest
}: {
  open: boolean;
  anchor: ReturnType<typeof useAnchoredPopover>;
  className?: string;
  children: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "children" | "style" | "popover">) {
  if (!open) return null;
  return (
    <LayerPortal nested>
      <div
        ref={popover.refs.setFloating}
        style={popover.floatingStyles}
        className={`${Z.popover} ${popover.isPositioned ? "opacity-100" : "opacity-0"} ${className ?? ""}`}
        {...rest}
      >
        {children}
      </div>
    </LayerPortal>
  );
}
