/**
 * Service worker: opens the side panel from the toolbar icon and enables it
 * only on CLM tabs. It reads tab addresses only; it never touches the page.
 */
import { isClmUrl } from "./contract";

const PANEL_PATH = "sidepanel.html";

async function updatePanel(tabId: number, url: string | undefined): Promise<void> {
  const enabled = isClmUrl(url);
  await chrome.sidePanel.setOptions(enabled ? { tabId, path: PANEL_PATH, enabled } : { tabId, enabled });
}

async function updateAllTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => (tab.id === undefined ? undefined : updatePanel(tab.id, tab.url))));
}

function init(): void {
  // Off everywhere by default; per-tab options turn it on for CLM tabs.
  chrome.sidePanel.setOptions({ enabled: false }).catch(console.error);
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
  updateAllTabs().catch(console.error);
}

chrome.runtime.onInstalled.addListener(init);
chrome.runtime.onStartup.addListener(init);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url !== undefined || changeInfo.status === "loading") {
    updatePanel(tabId, changeInfo.url ?? tab.url).catch(console.error);
  }
});
