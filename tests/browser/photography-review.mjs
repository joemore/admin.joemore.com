import { metadataDefaults } from "../../src/lib/photography/validation.ts";

export async function reviewTests({ page, button, origin, assert }) {
  const rows = Array.from({ length: 43 }, (_, index) => ({
    ...metadataDefaults,
    id: String(index),
    title: "Image " + index,
    media_type: "photo",
    album_ids: ["album"],
    tags: [],
    updated_at: "2026-01-01T00:00:00.123456+00:00",
    original_filename: "IMG_" + (index + 287).toString().padStart(4, "0") + ".jpg",
    storage_status: "ready",
    status: "draft",
    original_gps_reviewed: false,
    location_visibility: "hidden",
    latitude: index ? null : 0,
    longitude: index ? null : 0,
    country: index ? null : "Brazil",
    camera_settings: { CaptureDate: "1985-03-03", EstimatedCaptureDateRange: ["1984", "1986"], LocationSource: "Notebook" },
    thumbnail_url: (index < 2 ? "/expired/" : "/thumb/") + index,
    preview_url: null,
  }));

  const errors = [],
    requests = [],
    patches = [];
  let expired = true,
    conflict = false,
    bulk;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    const json = (body, status = 200) => route.fulfill({ json: body, status });
    requests.push(path);
    if (url.origin !== origin) {
      errors.push("Unexpected host");
      return route.abort();
    }
    if (path === "/photography" || path === "/photography/upload" || path === "/test.js") return route.fallback();
    if (path.startsWith("/expired/") || (expired && path === "/thumb/1")) return route.fulfill({ status: 403 });
    if (/^\/(thumb|large)\/\d+$/.test(path))
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 40"><rect width="24" height="40" fill="#497"/></svg>',
      });
    if (path === "/api/photography/trash") return json({ adminId: "alice", items: [] });
    if (path === "/api/photography/catalog") return json({ tags: [], albums: [{ id: "album", title: "2026" }] });
    if (path === "/api/photography/bulk") {
      bulk = request.postDataJSON();
      return json({ updated: 1 });
    }
    if (path === "/api/photography/uploads") return json({ error: "Fixture stopped after preparation." }, 409);
    if (path === "/api/photography") {
      const query = url.searchParams,
        current = Number(query.get("page")),
        size = Number(query.get("pageSize"));
      const filtered = rows.filter(
        (row) =>
          (!query.get("q") || row.original_filename.includes(query.get("q"))) &&
          (query.get("attention") !== "alt" || !row.alt_text?.trim()),
      );
      if (query.get("sort") === "taken_oldest") filtered.reverse();
      return json({ pageSize: size, page: current, count: filtered.length, items: filtered.slice((current - 1) * size, current * size) });
    }
    if (/^\/api\/photography\/\d+$/.test(path)) {
      const row = rows[Number(path.split("/").pop())];
      if (request.method() === "PATCH") {
        patches.push(request.postDataJSON());
        if (conflict) return json({ error: "Item changed" }, 409);
        Object.assign(row, patches.at(-1).metadata);
      }
      return json({ item: { ...row, thumbnail_url: "/thumb/" + row.id, preview_url: "/large/" + row.id } });
    }
    errors.push("Unexpected request " + path);
    return route.abort();
  });
  const editor = page.getByRole("dialog");
  const sort = page.getByLabel("Sort photography");
  const grid = page.locator(".photo-grid");
  const waitTitle = (id) => editor.getByRole("heading", { name: "Image " + id, exact: true }).waitFor();
  await page.goto(origin + "/photography");
  await button("Retry thumbnail").waitFor();
  assert.equal(requests.filter((path) => path === "/api/photography/1").length, 1);
  assert.equal(requests.filter((path) => path === "/api/photography/0").length, 1);
  expired = false;
  await button("Retry thumbnail").click();
  await page.locator('.photo-grid img[src="/thumb/1"]').waitFor();
  assert.equal(requests.filter((path) => path === "/api/photography/1").length, 2);
  rows[0].thumbnail_url = "/thumb/0";
  rows[1].thumbnail_url = "/thumb/1";
  assert.equal(await sort.inputValue(), "taken");
  assert.equal(
    await grid
      .locator("img")
      .first()
      .evaluate((image) => getComputedStyle(image).objectFit),
    "cover",
  );
  await button("Fit").click();
  assert.equal(
    await grid
      .locator("img")
      .first()
      .evaluate((image) => getComputedStyle(image).objectFit),
    "contain",
  );
  await page.getByLabel("Select Image 0", { exact: true }).check();
  await page.getByLabel("Select Image 1", { exact: true }).check();
  await button("Edit selected").click();
  const panel = page.locator(".photo-bulk-panel");
  await panel.getByLabel("Country", { exact: true }).fill("Kenya");
  await panel.getByText("Preview · 1 of 2 will change").waitFor();
  await panel.locator(".photo-fill-mode select").selectOption("overwrite");
  await panel.getByText("Preview · 2 of 2 will change").waitFor();
  await panel.locator(".photo-fill-mode select").selectOption("fill");
  await button("Apply to selected").click();
  await page.getByText("Updated 1 selected item.").waitFor();
  assert.deepEqual(bulk.expected_versions, { 0: rows[0].updated_at, 1: rows[1].updated_at });
  assert.deepEqual(bulk.metadata, { country: "Kenya" });
  assert.equal(bulk.overwrite, false);
  await button("Next").click();
  await button("Edit Image 42").waitFor();
  await page.getByLabel("Select Image 42").check();
  await button("Edit selected").click();
  assert.equal(await panel.getByLabel("Country", { exact: true }).inputValue(), "");
  await sort.selectOption("taken_oldest");
  await page.getByText("Page 1 of 2").waitFor();
  await panel.waitFor({ state: "hidden" });
  await page.reload();
  await button("Edit Image 42").waitFor();
  assert.equal(await sort.inputValue(), "taken_oldest");
  await button("List view").click();
  await page.getByLabel("Search photography").fill("0287");
  await page.getByText("1 item matching filters").waitFor();
  await sort.selectOption("taken");
  assert.equal(await page.getByLabel("Search photography").inputValue(), "0287");
  await page.getByText("IMG_0287.jpg · photo").waitFor();
  assert.equal(
    requests.some((path) => path.startsWith("/large/")),
    false,
  );
  await page.getByLabel("Search photography").fill("");
  await page.getByLabel("Needs attention").selectOption("alt");
  await button("Missing GPS · IMG_0322.jpg").click();
  await waitTitle(35);
  await editor.locator('.photo-large-preview img[src="/large/35"]').waitFor();
  assert.deepEqual(
    requests.filter((path) => path.startsWith("/large/")),
    ["/large/35"],
  );
  await editor.getByText("Notebook").waitFor();
  await editor.getByLabel("Paste latitude, longitude").evaluate((input) => {
    const data = new DataTransfer();
    data.setData("text/plain", "0, 0");
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  assert.equal(await editor.getByLabel("Latitude", { exact: true }).inputValue(), "0");
  assert.equal(await editor.locator("select").inputValue(), "hidden");
  await button("Previous", editor).click();
  await editor.getByLabel("Place name").fill("Keep this draft");
  await button("Next", editor).click();
  await editor.getByRole("tab", { name: "Details" }).click();
  await editor.getByText("1985-03-03").waitFor();
  await editor.getByLabel("Alt text").fill("Forest");
  conflict = true;
  await button("Save & next", editor).click();
  await editor.getByText("Item changed").waitFor();
  await waitTitle(35);
  assert.equal(await editor.getByLabel("Alt text").inputValue(), "Forest");
  conflict = false;
  await button("Save & next", editor).click();
  await waitTitle(36);
  assert.deepEqual(patches.at(-1), {
    expected_updated_at: rows[35].updated_at,
    metadata: { alt_text: "Forest", latitude: 0, longitude: 0 },
  });
  assert.equal(await editor.getByRole("tab", { selected: true }).innerText(), "Details");
  await editor.getByLabel("Alt text").fill("River");
  await button("Save & next", editor).click();
  await waitTitle(37);
  await button("Edit Image 34", editor).click();
  await editor.getByRole("tab", { name: "Location" }).click();
  assert.equal(await editor.getByLabel("Place name").inputValue(), "Keep this draft");
  await button("Close editor").click();
  await button("Discard unsaved edits").click();
  await page.setViewportSize({ width: 390, height: 850 });
  await button("Grid view").click();
  await grid.waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(
    requests.some((path) => /download|original/.test(path)),
    false,
  );
  await page.getByLabel("Needs attention").selectOption("");
  await button("Edit Image 35").click();
  await editor.getByLabel("Alt text").fill("Forest trail");
  await button("Save & next", editor).click();
  await waitTitle(36);
  await button("Edit Image 42", editor).click();
  await editor.getByLabel("Alt text").fill("Clouds");
  await button("Save & next", editor).click();
  await editor.getByText("Changes saved. No more matching items to review.").waitFor();
  await button("Close editor").click();
  await page.getByText("Page 2 of 2").waitFor();
  await page.addInitScript(() => {
    const create = URL.createObjectURL,
      revoke = URL.revokeObjectURL;
    window.temporaryUrls = new Set();
    URL.createObjectURL = (file) => {
      const url = create(file);
      window.temporaryUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      window.temporaryUrls.delete(url);
      revoke(url);
    };
  });
  await page.goto(origin + "/photography/upload");
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 800;
    const file = await new Promise((resolve) => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([file], "sample.png", { type: "image/png" }));
    const input = document.querySelector("input[type=file]");
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await button("Import 1 item").click();
  await page.getByText("Fixture stopped after preparation.").waitFor();
  const widths = await page.locator(".photo-import-preview img, .photo-import-large-preview img").evaluateAll(async (images) =>
    Promise.all(
      images.map(async (image) => {
        await image.decode();
        return image.naturalWidth;
      }),
    ),
  );
  assert.deepEqual(widths, [480, 1000]);
  await button("Remove sample.png from queue").click();
  assert.equal(await page.evaluate(() => window.temporaryUrls.size), 0);
  assert.deepEqual(errors, []);
  console.log("Photography review browser checks passed on 43 local fixtures.");
}
