"use client";

import * as T from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export const TooltipProvider = T.Provider;

export function Tooltip({ content, children, side = "top" }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={6} className="z-50 max-w-xs rounded border border-line bg-raised px-2 py-1 text-xs text-fg shadow-[0_4px_16px_rgb(0_0_0/0.25)]">
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
