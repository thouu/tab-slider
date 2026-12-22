// This comments are preprocessed and in final browser bundle will appear an appropriate API.
/* @exclude */ import * as api from "./apis/chrome.js"; /* @endexclude */
/* @echo "import * as api from './apis/" *//* @echo browser *//* @echo ".js';" */

import { getDelay, getMaxTabs, getMovePinnedTabs } from "./utils/index.js";

const NEW_TAB_SETTLE_DELAY_MS = 50;
const CLAUDE_OPENED_TAB_WINDOW_MS = 5000;
const BLANK_NEW_TAB_PATTERN = /^[a-z-]+:\/\/new-?tab(-page)?\/?$/i;

let timeout;

// The tab waiting to slide in each group Claude in Chrome works in, by group id.
const claudeSlides = new Map();
// The group each tab was in when Claude last used it, and when, by tab id.
const claudeUses = new Map();
// Tabs that Claude opened in the foreground and that were not activated yet.
const claudeForegroundTabs = new Set();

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

api.onTabActivated((tabId) => {
  clearTimeout(timeout);
  // Claude brought this tab up, not the user, so its group stays where it is.
  if (claudeForegroundTabs.delete(tabId)) return;
  void scheduleTabSlide();
});

api.onTabCreated((tab) => {
  if (isForegroundTabFromClaude(tab)) {
    claudeForegroundTabs.add(tab.id);
    void slideClaudeTab(tab.id, tab.groupId, NEW_TAB_SETTLE_DELAY_MS);
    return;
  }

  void handleBackgroundTabInGroup(tab);
  void handleCreatedTab(tab);
});

// A new tab is either created in a group or added to it right after.
api.onTabUpdated(({ changes, tab }) => {
  if (Number.isInteger(changes.groupId)) void handleBackgroundTabInGroup(tab);
});

// Sent by claude.js.
api.onPageMessage(({ message, tab }) => {
  if (!message || message.type !== "claude-used-tab" || !isTabLike(tab)) return;
  // The user switched to the tab, which the activation above already handles.
  if (message.justShown && tab.active) return;

  if (!isGroupedTab(tab)) return;

  rememberClaudeUse(tab.id, tab.groupId);
  void scheduleClaudeTabSlide(tab.id, tab.groupId);
});

function isBlankNewTab(tab) {
  return BLANK_NEW_TAB_PATTERN.test(tab.pendingUrl || tab.url || "");
}

function forgetOldClaudeUses() {
  const now = Date.now();
  for (const [tabId, { usedAt }] of claudeUses) {
    if (now - usedAt > CLAUDE_OPENED_TAB_WINDOW_MS) claudeUses.delete(tabId);
  }
}

function rememberClaudeUse(tabId, groupId) {
  forgetOldClaudeUses();
  claudeUses.set(tabId, { groupId, usedAt: Date.now() });
}

function isClaudeWorkingInGroup(groupId) {
  forgetOldClaudeUses();
  return Array.from(claudeUses.values()).some((use) => use.groupId === groupId);
}

// Whether a new tab came to the front because Claude clicked a link.
function isForegroundTabFromClaude(tab) {
  return (
    isTabLike(tab) &&
    tab.active &&
    isGroupedTab(tab) &&
    !isBlankNewTab(tab) &&
    isClaudeWorkingInGroup(tab.groupId)
  );
}

// Whether a new background tab came from a link that Claude clicked. The browser
// reports the tab the user is looking at as its opener, whichever tab the link was
// in, so an opener outside the group means that the user did not click it.
async function isBackgroundTabFromClaude(tab) {
  if (!isValidTabId(tab.openerTabId) || !isClaudeWorkingInGroup(tab.groupId)) {
    return false;
  }
  if (claudeUses.has(tab.openerTabId)) return true;

  const opener = await api.getTab(tab.openerTabId);
  return isTabLike(opener) && opener.groupId !== tab.groupId;
}

async function handleBackgroundTabInGroup(tab) {
  try {
    if (!isTabLike(tab) || !isGroupedTab(tab) || tab.active) return;

    // Claude opens a blank tab in the background, then adds it to its group.
    if (isBlankNewTab(tab) || (await isBackgroundTabFromClaude(tab))) {
      await slideClaudeTab(tab.id, tab.groupId, 0);
    }
  } catch (error) {
    logBackgroundError("handle a tab opened by Claude", error);
  }
}

async function scheduleClaudeTabSlide(tabId, groupId) {
  const pending = claudeSlides.get(groupId);
  if (pending && pending.tabId === tabId) return;

  await slideClaudeTab(tabId, groupId);
}

// Puts a tab Claude uses first in its group, and leaves the group where it is.
// Waits for the user's slide delay unless told otherwise.
async function slideClaudeTab(tabId, groupId, delayMs) {
  const slide = { tabId };
  claudeSlides.set(groupId, slide);

  try {
    await delay(delayMs === undefined ? (await getDelay()) * 1000 : delayMs);
    // Claude moved on to another tab of the group in the meantime.
    if (claudeSlides.get(groupId) !== slide) return;

    await moveTabToGroupStart(tabId, groupId);
  } catch (error) {
    logBackgroundError("slide a tab used by Claude", error);
  } finally {
    if (claudeSlides.get(groupId) === slide) claudeSlides.delete(groupId);
  }
}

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
