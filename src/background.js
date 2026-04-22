// This comments are preprocessed and in final browser bundle will appear an appropriate API.
/* @exclude */ import * as api from "./apis/chrome.js"; /* @endexclude */
/* @echo "import * as api from './apis/" *//* @echo browser *//* @echo ".js';" */

import { getDelay, getMaxTabs, getMovePinnedTabs } from "./utils/index.js";

const NEW_TAB_SETTLE_DELAY_MS = 50;

let timeout;

function getTabIndex(tab) {
  return tab && Number.isInteger(tab.index) ? tab.index : Number.MAX_SAFE_INTEGER;
}

function byIndexAsc(a, b) {
  return getTabIndex(a) - getTabIndex(b);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidTabId(id) {
  return Number.isInteger(id);
}

function isTabLike(tab) {
  return !!tab && isValidTabId(tab.id);
}

function normalizeTabs(tabs) {
  return Array.isArray(tabs) ? tabs.filter(isTabLike) : [];
}

function logBackgroundError(action, error) {
  console.error(`Tab Slider: failed to ${action}`, error);
}

api.onTabActivated(() => {
  clearTimeout(timeout);
  void scheduleTabSlide();
});

api.onTabCreated((tab) => {
  void handleCreatedTab(tab);
});

async function scheduleTabSlide() {
  try {
    const delaySeconds = await getDelay();
    timeout = setTimeout(() => {
      void triggerTabSlide();
    }, delaySeconds * 1000);
  } catch (error) {
    logBackgroundError("schedule tab slide", error);
  }
}

async function handleCreatedTab(tab) {
  try {
    if (!isTabLike(tab)) return;

    await delay(NEW_TAB_SETTLE_DELAY_MS);

    const activeTab = await api.getActiveTab();
    if (!isTabLike(activeTab) || activeTab.id !== tab.id) return;

    await moveTab(activeTab);
  } catch (error) {
    logBackgroundError("handle tab creation", error);
  }
}

async function removeOverflownTabs() {
  try {
    const tabs = normalizeTabs(await api.getAllTabs());
    const maxTabs = await getMaxTabs();
    if (tabs.length <= maxTabs) return;

    const overflowTabIds = tabs
      .slice()
      .sort(byIndexAsc)
      .slice(maxTabs)
      .map((tab) => tab.id)
      .filter(isValidTabId);

    if (!overflowTabIds.length) return;

    await api.removeTab(overflowTabIds);
  } catch (error) {
    logBackgroundError("remove overflown tabs", error);
  }
}

async function moveTab(tab) {
  try {
    if (!isTabLike(tab)) return;

    const tabs = normalizeTabs(await api.getAllTabs());
    if (!tabs.length) return;

    if (tab.pinned && !(await getMovePinnedTabs())) return;

    const pinnedTabs = tabs.filter((candidate) => candidate.pinned);
    if (tab.groupId > 0 && !tab.pinned) {
      // Since Chrome 88; Pinned tabs cannot be in the group.
      // However, the condition above additionally restricts it.
      const groupId = tab.groupId;
      const tabIds = [tab]
        .concat(
          tabs.filter(
            (candidate) => candidate.groupId === groupId && candidate.id !== tab.id
          )
        )
        .sort(byIndexAsc)
        .map((candidate) => candidate.id)
        .filter(isValidTabId);

      if (!tabIds.length) return;

      await api.moveTab(tabIds, pinnedTabs.length);
      await api.groupTabs(tabIds, groupId);
      await removeOverflownTabs();
      return;
    }

    await api.moveTab(
      tab.id,
      tab.pinned ? Math.max(0, pinnedTabs.length - 1) : pinnedTabs.length
    );
    await removeOverflownTabs();
  } catch (error) {
    logBackgroundError("move tab", error);
  }
}

async function triggerTabSlide() {
  try {
    const tab = await api.getActiveTab();
    if (!isTabLike(tab)) return;

    await moveTab(tab);
  } catch (error) {
    logBackgroundError("trigger tab slide", error);
  }
}
