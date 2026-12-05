"use client";

import { useEffect, useState } from "react";

/** Re-render every `ms` so relative timestamps ("12s ago") stay fresh. */
export function useNow(ms = 5_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
