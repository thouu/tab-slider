const TAB_MUTATION_RETRY_DELAYS_MS = [50, 100, 200];
const TAB_EDIT_LOCK_ERROR_PATTERN = /tabs cannot be edited right now/i;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorMessage(error) {
  if (typeof error === "string") return error;
  if (error && typeof error.message === "string") return error.message;
  return "";
}

function isRetryableTabMutationError(error) {
  return TAB_EDIT_LOCK_ERROR_PATTERN.test(getErrorMessage(error));
}

function logApiError(action, error) {
  console.error(`Tab Slider: ${action} failed`, error);
}

function callChromeApi(invoker) {
  return new Promise((resolve, reject) => {
    try {
      invoker((result) => {
        const errorMessage =
          chrome.runtime &&
          chrome.runtime.lastError &&
          chrome.runtime.lastError.message;
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(result);
      });
    } catch (error) {
      reject(error);
    }
  });
}

async function withTabMutationRetry(operation) {
  let lastError = null;

  for (let attempt = 0; attempt <= TAB_MUTATION_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;

      if (
        !isRetryableTabMutationError(error) ||
        attempt === TAB_MUTATION_RETRY_DELAYS_MS.length
      ) {
        throw error;
      }

      await delay(TAB_MUTATION_RETRY_DELAYS_MS[attempt]);
    }
  }

  throw lastError;
}

async function invokeCallback(callback, value) {
  if (typeof callback !== "function") return value;
  await callback(value);
  return value;
}

function addSafeListener(event, eventName, transform, callback) {
  event.addListener((...payload) => {
    Promise.resolve()
      .then(() => callback(transform(...payload)))
      .catch((error) => logApiError(eventName, error));
  });
}

async function queryTabs(queryInfo) {
  try {
    const tabs = await callChromeApi((callback) =>
      chrome.tabs.query(queryInfo, callback)
    );

    return Array.isArray(tabs) ? tabs : [];
  } catch (error) {
    logApiError("tabs.query", error);
    return [];
  }
}

async function runTabMutation(operation, callback) {
  const result = await withTabMutationRetry(operation);
  return invokeCallback(callback, result);
}

export async function moveTab(id, index, callback) {
  return runTabMutation(
    () =>
      callChromeApi((done) =>
        chrome.tabs.move(
          id,
          {
            index: index,
          },
          done
        )
      ),
    callback
  );
}

export function canMoveGroups() {
  return !!(chrome.tabGroups && typeof chrome.tabGroups.move === "function");
}

export async function moveGroup(groupId, index, callback) {
  return runTabMutation(
    () =>
      callChromeApi((done) =>
        chrome.tabGroups.move(
          groupId,
          {
            index: index,
          },
          done
        )
      ),
    callback
  );
}

export async function getGroupTabs(groupId, callback) {
  const tabs = await queryTabs({
    groupId: groupId,
  });

  return invokeCallback(callback, tabs);
}

export function onTabActivated(callback) {
  addSafeListener(
    chrome.tabs.onActivated,
    "tabs.onActivated",
    ({ tabId }) => tabId,
    callback
  );
}

export function onTabCreated(callback) {
  addSafeListener(chrome.tabs.onCreated, "tabs.onCreated", (tab) => tab, callback);
}

export function onTabUpdated(callback) {
  addSafeListener(
    chrome.tabs.onUpdated,
    "tabs.onUpdated",
    (tabId, changes, tab) => ({ changes, tab }),
    callback
  );
}

export function onPageMessage(callback) {
  addSafeListener(
    chrome.runtime.onMessage,
    "runtime.onMessage",
    (message, { tab }) => ({ message, tab }),
    callback
  );
}

export async function groupTabs(tabIds, groupId, callback) {
  return runTabMutation(
    () =>
      callChromeApi((done) =>
        chrome.tabs.group(
          {
            tabIds,
            groupId,
          },
          done
        )
      ),
    callback
  );
}

export async function removeTab(ids, callback) {
  return runTabMutation(
    () => callChromeApi((done) => chrome.tabs.remove(ids, done)),
    callback
  );
}

export async function getTab(id, callback) {
  const tab = await callChromeApi((done) => chrome.tabs.get(id, done));
  return invokeCallback(callback, tab);
}

export async function getAllTabs(callback) {
  const tabs = await queryTabs({
    lastFocusedWindow: true,
  });

  return invokeCallback(callback, tabs);
}

export async function getPinnedTabsNumber(callback) {
  const tabs = await queryTabs({
    lastFocusedWindow: true,
    pinned: true,
  });

  return invokeCallback(callback, tabs.length);
}

export async function getActiveTab(callback) {
  const [tab] = await queryTabs({
    active: true,
    lastFocusedWindow: true,
  });

  return invokeCallback(callback, tab || null);
}

/**
 * @param {string} key
 * @param {string} value
 * @returns {Promise}
 */
export async function setStorage(key, value) {
  return chrome.storage.local.set({ [key]: value });
}

/**
 * @param {string} key
 * @returns {Promise<string | undefined>}
 */
export async function getStorage(key) {
  return ((await chrome.storage.local.get([key])) || {})[key];
}

/**
 * @param {string} key
 * @returns {Promise<boolean>}
 */
export async function hasStorageKey(key) {
  const result = await chrome.storage.local.get([key]);
  return Object.prototype.hasOwnProperty.call(result, key);
}
