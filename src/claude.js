// Runs in web pages and tells the background script when Claude in Chrome starts
// using the page's tab.
//
// Claude mostly works in background tabs without activating them, so no tab event
// fires. What it does do is draw a marker (glow border, cursor, stop button) in the
// page, inside a closed shadow root, and hide that marker for a moment whenever it
// reads, clicks or takes a screenshot. Only that marker is looked at here, never
// the page's own content.

const GLOW_ID = "claude-agent-glow-border";
const WORKING_PART_IDS = new Set([
  GLOW_ID,
  "claude-agent-stop-container",
  "claude-cursor-layer",
  "claude-page-tag",
  "claude-phantom-cursor",
]);
const HIDDEN_ATTRIBUTES = new Set(["data-captured", "data-unseen"]);
// Marker changes this soon after the page was shown can come from showing it.
const JUST_SHOWN_MS = 500;

let marker = null;
let shownAt = -Infinity;

function reportClaudeUse() {
  try {
    const justShown = performance.now() - shownAt < JUST_SHOWN_MS;
    chrome.runtime
      .sendMessage({ type: "claude-used-tab", justShown })
      .catch(() => {});
  } catch (error) {
    // Tab Slider was reloaded or removed, and this copy of the script is orphaned.
    stop();
  }
}

function isClaudeUse(record) {
  if (record.type === "childList") {
    return Array.from(record.addedNodes).some((node) =>
      WORKING_PART_IDS.has(node.id)
    );
  }

  const { target, attributeName } = record;
  if (target.id === "claude-phantom-cursor") return attributeName === "style";
  if (target.id !== GLOW_ID) return false;

  // Coming back after a tool has run is not a new use, so only hiding counts.
  return HIDDEN_ATTRIBUTES.has(attributeName)
    ? record.oldValue === null && target.hasAttribute(attributeName)
    : target.style.display === "none";
}

const markerObserver = new MutationObserver((records) => {
  if (records.some(isClaudeUse)) reportClaudeUse();
});

function getMarker(node) {
  if (!(node instanceof HTMLDivElement)) return null;

  const root = chrome.dom.openOrClosedShadowRoot(node);
  const style = root && root.querySelector("style");
  return style && style.textContent.includes(GLOW_ID) ? root : null;
}

function findMarker(nodes) {
  for (const node of nodes) {
    const found = getMarker(node);
    if (!found || found === marker) continue;

    marker = found;
    markerObserver.disconnect();
    markerObserver.observe(marker, {
      attributeFilter: ["style", ...HIDDEN_ATTRIBUTES],
      attributeOldValue: true,
      childList: true,
      subtree: true,
    });
    if (marker.getElementById(GLOW_ID)) reportClaudeUse();
  }
}

// Claude adds its marker straight to the body, so there is no need to watch deeper.
const pageObserver = new MutationObserver((records) => {
  if (records.some(({ target }) => target === document.documentElement)) {
    observePage();
  }
  for (const { addedNodes } of records) findMarker(addedNodes);
});

function observePage() {
  pageObserver.disconnect();
  pageObserver.observe(document.documentElement, { childList: true });
  if (!document.body) return;

  pageObserver.observe(document.body, { childList: true });
  findMarker(document.body.children);
}

// Claude makes the background page it works in count as visible.
function onVisibilityChange() {
  if (document.hidden) return;

  shownAt = performance.now();
  if (marker && marker.getElementById(GLOW_ID)) reportClaudeUse();
}

function stop() {
  pageObserver.disconnect();
  markerObserver.disconnect();
  document.removeEventListener("visibilitychange", onVisibilityChange);
}

document.addEventListener("visibilitychange", onVisibilityChange);
observePage();
