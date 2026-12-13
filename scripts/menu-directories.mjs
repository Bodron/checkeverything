export const directories = {
  wolt: {
    url: "https://wolt.com/ro/rou/iasi/restaurants",
    menuPath: /^\/ro\/rou\/iasi\/restaurant\/[^/]+\/?$/,
  },
  glovo: {
    url: "https://glovoapp.com/ro/ro/iasi/categories/mancare_1",
    menuPath: /^\/ro\/ro\/iasi\/stores\/[^/]+\/?$/,
  },
  iasi: {
    url: "https://iasi-delivery.ro/sitemap.xml",
    menuPath: /^\/restaurants\/[^/]+\/?$/,
  },
};

export function discoverMenuUrls($, source) {
  const { url, menuPath } = directories[source];
  const base = new URL(url);
  const candidates = source === "iasi"
    ? $("loc").map((_, node) => $(node).text().trim()).get()
    : $("a[href]").map((_, node) => $(node).attr("href")).get();

  const menus = new Set();
  for (const candidate of candidates) {
    let link;
    try {
      link = new URL(candidate, base);
    } catch {
      continue;
    }
    if (link.origin === base.origin && menuPath.test(link.pathname)) {
      menus.add(`${link.origin}${link.pathname.replace(/\/$/, "")}`);
    }
  }
  return [...menus];
}
