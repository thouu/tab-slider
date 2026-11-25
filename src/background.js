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

function isGroupedTab(tab) {
  // Ungrouped tabs report -1 (TAB_GROUP_ID_NONE); older browsers omit groupId.
  return Number.isInteger(tab.groupId) && tab.groupId >= 0;
}

function firstTabOf(result) {
  return Array.isArray(result) ? result[0] : result;
}

// Moves the whole group to the leftmost unpinned position, then puts `tab`
// first inside it. The group itself is never taken apart: moving its tabs
// with tabs.move (as earlier versions did) pulls them out of the group and
// back in, which extensions that own the group (e.g. Claude in Chrome) see
// as their tabs leaving it, and which can delete the group outright.
async function moveGroupedTab(tab, firstUnpinnedIndex) {
  const groupId = tab.groupId;

  if (api.canMoveGroups()) {
    await api.moveGroup(groupId, firstUnpinnedIndex);
  }

  await moveTabToGroupStart(tab.id, groupId);
}

async function moveTabToGroupStart(tabId, groupId) {
  const groupTabs = normalizeTabs(await api.getGroupTabs(groupId)).sort(byIndexAsc);
  if (!groupTabs.some((candidate) => candidate.id === tabId)) return;

  const [firstTab] = groupTabs;
  if (firstTab.id === tabId) return;

  // The tab lands just before the group's current first tab, so it stays
  // inside the group.
  const movedTab = firstTabOf(await api.moveTab(tabId, getTabIndex(firstTab)));

  // Safety net in case a browser drops it out of the group anyway.
  if (
    movedTab &&
    Number.isInteger(movedTab.groupId) &&
    movedTab.groupId !== groupId
  ) {
    await api.groupTabs([tabId], groupId);
  }
}

async function moveTab(tab) {
  try {
    if (!isTabLike(tab)) return;

    const tabs = normalizeTabs(await api.getAllTabs());
    if (!tabs.length) return;

    if (tab.pinned && !(await getMovePinnedTabs())) return;

    const pinnedTabs = tabs.filter((candidate) => candidate.pinned);
    if (isGroupedTab(tab) && !tab.pinned) {
      // Since Chrome 88; Pinned tabs cannot be in the group.
      // However, the condition above additionally restricts it.
      await moveGroupedTab(tab, pinnedTabs.length);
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
