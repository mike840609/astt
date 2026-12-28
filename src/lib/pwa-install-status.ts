type StandaloneEnvironment = {
  displayModeStandalone: boolean;
  navigatorStandalone: boolean;
};

type PwaInstallEligibility = {
  userAgent: string;
  isStandalone: boolean;
  wasDismissed: boolean;
  hasInstallPrompt: boolean;
};

export function isStandalonePwa({
  displayModeStandalone,
  navigatorStandalone,
}: StandaloneEnvironment): boolean {
  return displayModeStandalone || navigatorStandalone;
}

export function shouldOfferPwaInstall({
  userAgent,
  isStandalone,
  wasDismissed,
  hasInstallPrompt,
}: PwaInstallEligibility): boolean {
  if (!hasInstallPrompt || isStandalone || wasDismissed) return false;

  // Desktop and iOS are covered elsewhere; only Android gets the install toast.
  return /Android/i.test(userAgent);
}

type BrowserInfo = Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">;

export function isAppleMobile({ userAgent, platform, maxTouchPoints }: BrowserInfo) {
  // iPadOS can request a desktop site and identify as a Mac.
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
}

export function installPlatform(browser: BrowserInfo) {
  if (isAppleMobile(browser)) return "ios";
  const { userAgent } = browser;
  if (!/Chrome\//i.test(userAgent) || /; wv\)|SamsungBrowser|OPR\//i.test(userAgent)) return null;
  return /Android/i.test(userAgent) ? "android" : "desktop";
}
