"use client";

import React, { useState, useCallback } from "react";
import { useEscapeLayer } from "@/utils/escape-stack";
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useClick,
  useDismiss,
  useInteractions,
  useRole,
  FloatingPortal,
  type Placement,
} from "@floating-ui/react";
import { cn } from "@/lib/utils";
import { useLayerRoot, Z } from "./layer";

interface DropdownProps {
  trigger: React.ReactNode;
  children: React.ReactNode;
  placement?: Placement;
  className?: string;
  /**
   * Optional controlled open state. When provided (with onOpenChange) the parent
   * drives open/close — e.g. a select-style menu that closes when an item is
   * picked. Omit both for the default uncontrolled behaviour.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function Dropdown({
  trigger,
  children,
  placement = "bottom-start",
  className,
  open,
  onOpenChange,
}: DropdownProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : uncontrolledOpen;
  const setIsOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open: isOpen,
    onOpenChange: setIsOpen,
    placement,
    strategy: "fixed",
    middleware: [offset(4), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });

  // The enclosing dialog's layer when inside one (so the menu stacks above
  // that dialog), else <body>.
  const layerRoot = useLayerRoot();
  const click = useClick(context);
  // Escape goes through the shared layer stack (utils/escape-stack) so only the
  // topmost layer closes; floating-ui's own Escape handler would race it.
  const dismiss = useDismiss(context, { escapeKey: false });
  useEscapeLayer(isOpen, () => setIsOpen(false));
  const role = useRole(context, { role: "menu" });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    click,
    dismiss,
    role,
  ]);

  return (
    <>
      <div ref={refs.setReference} {...getReferenceProps()}>
        {trigger}
      </div>

      {isOpen && (
        <FloatingPortal root={layerRoot ?? undefined}>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            className={cn(
              // Portaled to the layer root (ds/layer.tsx), at the popover tier.
              Z.popover,
              "min-w-[180px] max-h-[min(400px,60vh)] overflow-y-auto py-1 bg-[var(--color-bg-elevated)] border border-[var(--color-border-primary)] rounded-[var(--radius-lg)] shadow-[var(--shadow-lg)] transition-opacity duration-[var(--duration-fast)]",
              isPositioned ? "opacity-100" : "opacity-0",
              className,
            )}
          >
            {children}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}

interface DropdownItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  destructive?: boolean;
  icon?: React.ReactNode;
}

export function DropdownItem({
  children,
  destructive,
  icon,
  className,
  ...props
}: DropdownItemProps) {
  return (
    <button
      className={cn(
        "flex w-full items-center gap-2.5 px-3 py-2.5 min-h-[44px] text-sm transition-colors outline-none cursor-pointer",
        destructive
          ? "text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)]"
          : "text-[var(--color-text-primary)] hover:bg-[var(--color-hover)]",
        "focus-visible:bg-[var(--color-hover)]",
        "[&_svg]:size-4 [&_svg]:shrink-0",
        className,
      )}
      role="menuitem"
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}

export function DropdownSeparator() {
  return (
    <div className="my-1 h-px bg-[var(--color-border-primary)]" role="separator" />
  );
}

export function DropdownLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-3 py-1.5 text-xs font-medium text-[var(--color-text-tertiary)]">
      {children}
    </div>
  );
}
