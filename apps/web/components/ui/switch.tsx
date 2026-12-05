"use client";

import * as S from "@radix-ui/react-switch";

export function Switch(props: S.SwitchProps) {
  return (
    <S.Root
      {...props}
      className="relative h-4 w-7 shrink-0 rounded-full border border-line-strong bg-sunken transition-colors data-[state=checked]:border-accent data-[state=checked]:bg-accent"
    >
      <S.Thumb className="block size-3 translate-x-[1px] rounded-full bg-fg transition-transform data-[state=checked]:translate-x-[13px] data-[state=checked]:bg-accent-fg" />
    </S.Root>
  );
}
