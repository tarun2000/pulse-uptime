"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-render the server component periodically (status pages are left open on wall screens). */
export function AutoRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
