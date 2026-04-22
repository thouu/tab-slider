// This comments are preprocessed and in final browser bundle will appear an appropriate API.
/* @exclude */ import * as api from "../apis/chrome.js"; /* @endexclude */
/* @echo "import * as api from '../apis/" *//* @echo browser *//* @echo ".js';" */

export const DEFAULT_DELAY = 1;
export const DEFAULT_MOVE_PINNED_TABS = true;
export const DEFAULT_MAX_TABS = 25;

function getNumberOrFallback(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export async function getDelay() {
  if (!(await api.hasStorageKey("delay"))) return DEFAULT_DELAY;

  return Math.max(0.1, getNumberOrFallback(await api.getStorage("delay"), DEFAULT_DELAY));
}

export async function setDelay(number) {
  const nextDelay = Math.max(0.1, getNumberOrFallback(number, DEFAULT_DELAY));
  await api.setStorage("delay", nextDelay);
  return nextDelay;
}

export async function getMovePinnedTabs() {
  if (!(await api.hasStorageKey("movePinnedTabs"))) return DEFAULT_MOVE_PINNED_TABS;

  const value = await api.getStorage("movePinnedTabs");
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return DEFAULT_MOVE_PINNED_TABS;
}

export async function setMovePinnedTabs(boolean) {
  const nextValue = !!boolean;
  await api.setStorage("movePinnedTabs", nextValue);
  return nextValue;
}

export async function getMaxTabs() {
  if (!(await api.hasStorageKey("maxTabs"))) return DEFAULT_MAX_TABS;

  return Math.max(
    2,
    Math.trunc(getNumberOrFallback(await api.getStorage("maxTabs"), DEFAULT_MAX_TABS))
  );
}

export async function setMaxTabs(number) {
  const nextValue = Math.max(
    2,
    Math.trunc(getNumberOrFallback(number, DEFAULT_MAX_TABS))
  );
  await api.setStorage("maxTabs", nextValue);
  return nextValue;
}
