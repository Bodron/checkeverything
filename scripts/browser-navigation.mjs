const transparentPixel = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export async function skipUnusedBrowserAssets({ page }) {
  await page.route("**/*", async (route) => {
    const type = route.request().resourceType();
    if (type === "image") {
      // A network error makes Iași Delivery replace the original src with its placeholder.
      // Let the page keep the original URL without downloading the photo during scraping.
      await route.fulfill({ contentType: "image/gif", body: transparentPixel });
      return;
    }
    if (type === "font" || type === "media") {
      await route.abort();
      return;
    }
    try {
      const response = await route.fetch({ timeout: 12_000 });
      await route.fulfill({ response });
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
}
