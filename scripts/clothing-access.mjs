export function clothingAccessState(url, status, html = "") {
  if (/\/risk\/(?:challenge|action\/limit)|[?&]captcha_type=|[?&]__cf_chl_|bgn_verification/.test(url)) return "verification";
  if (/\/login(?:\.html|\/|[?#]|$)/.test(url)) return "login";
  if ([401, 403, 429].includes(status)) return "blocked";
  // Zara can return an interstitial with HTTP 200 instead of a product page.
  if (/triggerInterstitialChallenge|[?&]bm-verify=/.test(html)) return "verification";
}
