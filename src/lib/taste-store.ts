"use client";

import { useSyncExternalStore } from "react";

import type { TastePrefs } from "./taste";

/** Taste preferences in localStorage, readable as a React external store. */

const KEY = "obedy-taste";
const listeners = new Set<() => void>();
let lastRaw: string | null | undefined;
let lastVal: TastePrefs | null = null;

function read(): TastePrefs | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return lastVal; // storage blocked: whatever this page view saved
  }
  if (raw !== lastRaw) {
    lastRaw = raw;
    try {
      lastVal = raw ? (JSON.parse(raw) as TastePrefs) : null;
    } catch {
      lastVal = null;
    }
  }
  return lastVal;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => e.key === KEY && cb();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function saveTastePrefs(p: TastePrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // storage blocked: keep the answer for this page view only
    lastRaw = JSON.stringify(p);
    lastVal = p;
  }
  listeners.forEach((l) => l());
}

/** undefined while not hydrated (server render), null when never answered. */
export function useTastePrefs(): TastePrefs | null | undefined {
  return useSyncExternalStore(subscribe, read, () => undefined);
}
