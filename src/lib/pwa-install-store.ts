import { installPlatform, isStandalonePwa } from "./pwa-install-status";

// The global install prompt can receive appinstalled before Settings mounts.
// Keep this tab's result across client navigation without persisting it after uninstall.
let installed = false;
const listeners = new Set<() => void>();

export function setInstalledInTab(value: boolean) {
  if (installed === value) return;
  installed = value;
  for (const notify of listeners) notify();
}

const standaloneQuery = "(display-mode: standalone)";

export function subscribeInstallStatus(notify: () => void) {
  const mode = window.matchMedia(standaloneQuery);
  listeners.add(notify);
  mode.addEventListener("change", notify);
  return () => {
    listeners.delete(notify);
    mode.removeEventListener("change", notify);
  };
}

export function getInstallPlatform() {
  if (
    installed ||
    isStandalonePwa({
      displayModeStandalone: window.matchMedia(standaloneQuery).matches,
      navigatorStandalone: (navigator as Navigator & { standalone?: boolean }).standalone === true,
    })
  )
    return null;
  return installPlatform(navigator);
}
