import { fixture, ready } from "../fixtures/photography.ts";
import { createTrashService } from "../../src/lib/photography/trash.ts";

export async function trashTests({ context, page, button, go, wait, origin, assert }) {
  const f = fixture();
  const item = await f.service.publish((await ready(f)).id);
  const { id } = item;
  const album = { id: "album", title: "At the lake", cover_item_id: id };
  f.advance(26 * 3600 * 1000);
  f.publicR2.failRemove = true;
  f.privateR2.previewUrl = async (key) => "/test/" + key;
  let mutations = 0;
  let drop = false;
  let outage = false;
  const admin = { role: "admin", userId: "alice" };
  let editorRequests = 0;
  await context.route(origin + "/api/photography**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice("/api/photography".length);
    const send = (json, status = 200) => route.fulfill({ json, status });
    if (path === "/catalog") return send({ tags: [], albums: [album] });
    const who = new URL(request.headers().referer).searchParams.get("as") ?? admin.userId;
    const trash = createTrashService({ ...f, admin: { ...admin, userId: who } });
    if (path === "/trash") {
      if (who === "editor") editorRequests++;
      if (outage) return send({ error: "Fixture read interruption" }, 503);
      return send(await trash.list());
    }
    if (!path || (path === "/" + id && request.method() === "GET")) {
      const row = await f.store.get(id);
      const view = row && !row.trashed_at && {
        ...row, album_ids: [album.id], tags: [], thumbnail_url: "/test/" + row.thumbnail_key,
        preview_url: "/test/" + row.preview_key, public_url: null,
      };
      if (path) return view ? send({ item: view }) : send({ error: "Unknown item" }, 404);
      return send({ pageSize: 36, page: 1, items: view ? [view] : [], count: view ? 1 : 0 });
    }
    if (!path.startsWith("/" + id) || !["POST", "DELETE"].includes(request.method())) return route.fallback();
    mutations++;
    const action = request.method() === "DELETE" ? "trash" : path.split("/").pop();
    const result = await trash.run(id, action, request.postDataJSON());
    if (drop) { drop = false; return route.abort(); }
    return send(result, result.status === "pending" ? 202 : 200);
  });

  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text) => { window.fixtureClipboard = text; } },
  }));
  const reminders = () => page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.startsWith("photography:r2-cleanup") && key.endsWith(":alice")).flatMap(([, text]) => JSON.parse(text)));
  const panel = page.locator(".photo-trash");
  const focus = () => page.evaluate(() => document.activeElement.innerText);
  await page.goto(origin + "/photography");
  await wait("R2 cleanup (0)");
  await page.locator("summary").click();
  await go("Delete…");
  await panel.getByText(/At the lake \(cover\)/).waitFor();
  assert.equal(await focus(), "Cancel");
  await go("Cancel");
  assert.equal(mutations, 0);

  await go("Edit My photograph");
  const editor = page.locator(".photo-editor");
  await go("Delete…", editor);
  await wait("Move to Trash");
  assert.equal(await focus(), "Cancel");
  await page.keyboard.press("Escape");
  await go("Delete…", editor);
  await go("Move to Trash");
  await wait("View Trash");
  assert.equal(await page.locator(".photo-trash-file").count(), 2);
  assert.match(await panel.innerText(), /An old public URL may still work/);
  assert.equal(await editor.count(), 0);
  const [first, second] = await reminders();
  assert.equal(first.key, item.public_key);
  assert.equal(second.key, item.public_thumbnail_key);

  const tab = await context.newPage();
  await tab.goto(origin + "/photography");
  await wait("R2 cleanup (2)", tab);
  outage = true;
  await page.reload();
  await page.getByText(/Last known count/).waitFor();
  await wait("R2 cleanup (2)");
  outage = false;
  await go("R2 cleanup (2)");
  await page.setViewportSize({ width: 375, height: 768 });
  await page.locator(".photo-trash-file").first().waitFor();
  assert.equal(await panel.evaluate((node) => node.scrollWidth === node.clientWidth), true);
  const display = page.getByRole("region", { name: "photo.png · Public CDN · Display file" });
  await go("Copy bucket", display);
  assert.equal(await page.evaluate(() => window.fixtureClipboard), first.bucket);
  await go("Copy key", display);
  assert.equal(await page.evaluate(() => window.fixtureClipboard), first.key);
  f.publicR2.objects.delete(first.key);
  await button("I deleted this in R2").first().click();
  await go("Confirm and verify");
  await wait("R2 cleanup (1)", tab);
  assert.deepEqual(f.publicR2.removed, []);
  await page.reload();
  await go("R2 cleanup (1)");
  await wait("Retry");
  assert.deepEqual(await reminders(), [second]);
  assert.match(await panel.innerText(), /-thumb.webp/);

  const restricted = await context.newPage();
  await restricted.addInitScript(() => Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Storage disabled", "SecurityError"); },
  }));
  await restricted.goto(origin + "/photography");
  await go("R2 cleanup (1)", restricted);
  await restricted.getByText(/Browser reminders are unavailable/).waitFor();
  await wait("Retry", restricted);
  await restricted.close();

  // R2 read failure after a manual report. Alice can silence her reminder,
  // but Bob still sees a pending file and restore remains unavailable.
  const head = f.publicR2.head.bind(f.publicR2);
  f.publicR2.head = async () => { throw new Error("read denied"); };
  await go("I deleted this in R2");
  await go("Confirm and verify");
  await page.getByText(/Reported removed/).waitFor();
  await page.reload();
  await go("R2 cleanup (0)");
  await page.getByText(/Reported removed/).waitFor();
  assert.deepEqual(await reminders(), []);
  const bob = await context.newPage();
  await bob.goto(origin + "/photography?as=bob");
  await wait("R2 cleanup (1)", bob);
  await go("Trash", bob);
  await wait("Restore as draft", bob);
  assert.equal(await button("Restore as draft", bob).isDisabled(), true);
  await bob.close();
  f.publicR2.head = head;
  await go("I deleted this in R2");
  await go("Confirm and verify");
  await page.getByText(/The object still exists/).first().waitFor();
  assert.deepEqual(f.publicR2.removed, []);

  f.publicR2.failRemove = false;
  await go("Retry");
  await go("Retry removal");
  await page.getByText("No outstanding cleanup.").waitFor();
  assert.deepEqual(await reminders(), []);
  await go("View Trash");
  await go("Delete permanently…");
  await wait("Delete permanently");
  assert.equal(await focus(), "Cancel");
  const filename = page.getByLabel("Type the original filename exactly to confirm");
  await filename.fill("wrong");
  assert.equal(await button("Delete permanently").isDisabled(), true);
  await go("Cancel");
  await go("Restore as draft");
  await page.getByText("Trash is empty.").waitFor();
  await go("Close");

  await page.locator("summary").click();
  await go("Delete…");
  drop = true;
  await go("Move to Trash");
  await wait("Restore as draft");
  assert.match(await panel.innerText(), /now in Trash/);
  await go("Delete permanently…");
  f.privateR2.failRemove = true;
  await filename.fill(item.original_filename);
  await go("Delete permanently");
  await wait("View Trash");
  const tasks = page.locator(".photo-trash-file");
  assert.equal(await tasks.count(), 3);
  assert.equal(await button("Retry", tasks.filter({ hasText: "Private R2 · Original" })).isDisabled(), true);
  await go("View Trash");
  assert.equal(await button("Restore as draft").isDisabled(), true);
  await go("View cleanup");
  f.privateR2.failRemove = false;
  for (const role of ["Preview", "Thumbnail", "Original"]) {
    await go("Retry", tasks.filter({ hasText: "Private R2 · " + role }));
    await go("Retry removal");
    await page.locator(".photo-trash-confirm").waitFor({ state: "detached" });
  }
  await page.getByText("No outstanding cleanup.").waitFor();
  assert.equal(await f.store.get(id), null);
  assert.equal(f.privateR2.removed.at(-1), item.original_key);

  await page.goto(origin + "/photography?as=editor");
  await page.getByText("Your collection starts here.").waitFor();
  assert.equal(await button("Trash").count(), 0);
  assert.equal(editorRequests, 0);
}
