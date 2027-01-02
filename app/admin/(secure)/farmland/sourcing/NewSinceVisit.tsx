"use client";

import { useEffect, useState } from "react";

export function NewSinceVisit({ firstSeen }: { firstSeen: string }) {
  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    const previous = window.localStorage.getItem("sourcing_last_visit");
    setIsNew(!previous || firstSeen > previous);
  }, [firstSeen]);
  useEffect(() => {
    window.localStorage.setItem("sourcing_last_visit", new Date().toISOString());
  }, []);
  if (!isNew) return null;
  return <span className="ml-1 rounded-sm bg-[var(--accent)] px-1 text-[10px] text-white">New</span>;
}
