import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const fixture = (name: string) => path.join(root, "tests", "fixtures", name);

test("fixed contract list markers reserve space without colliding with wrapped text", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("CRM Migration Validation Workbench");
  await expect(page.getByRole("heading", { name: "Fixed mapping contract" })).toBeVisible();

  const groups = await page.evaluate(() => {
    const definitions = [
      ["Required targets (8)", 8],
      ["Optional targets (3)", 3],
      ["Country aliases", 6],
      ["Lifecycle aliases", 3],
    ] as const;
    const rect = (value: DOMRect) => ({
      left: value.left,
      right: value.right,
      top: value.top,
      bottom: value.bottom,
      width: value.width,
      height: value.height,
    });
    const textRects = (element: Element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const rendered: ReturnType<typeof rect>[] = [];
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        rendered.push(...Array.from(range.getClientRects(), rect).filter((value) => value.width > 0 && value.height > 0));
      }
      return rendered;
    };

    return definitions.map(([label, expectedItems]) => {
      const list = document.querySelector(`ul[aria-label="${label}"]`);
      if (!(list instanceof HTMLUListElement)) throw new Error(`Missing semantic list: ${label}`);
      const card = list.closest("section");
      if (!(card instanceof HTMLElement)) throw new Error(`Missing contract card: ${label}`);
      const cardRect = rect(card.getBoundingClientRect());
      const items = Array.from(list.children).map((child) => {
        if (!(child instanceof HTMLLIElement)) throw new Error(`Non-list-item child: ${label}`);
        const itemRect = rect(child.getBoundingClientRect());
        const renderedText = textRects(child);
        const style = getComputedStyle(child);
        const markerStyle = getComputedStyle(child, "::marker");
        return {
          tagName: child.tagName,
          text: child.textContent?.trim() ?? "",
          visible: style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0,
          listStyleType: style.listStyleType,
          markerColor: markerStyle.color,
          markerFontSize: markerStyle.fontSize,
          itemRect,
          textRects: renderedText,
          markerReserve: renderedText.length ? renderedText[0].left - itemRect.left : 0,
        };
      });
      return { label, expectedItems, tagName: list.tagName, cardRect, items };
    });
  });

  const overlaps = (left: { left: number; right: number; top: number; bottom: number }, right: { left: number; right: number; top: number; bottom: number }) =>
    Math.min(left.right, right.right) - Math.max(left.left, right.left) > 0.5
      && Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top) > 0.5;

  expect(groups).toHaveLength(4);
  expect(groups.some((group) => new Set(group.items.map((item) => Math.round(item.itemRect.top))).size > 1)).toBe(true);
  for (const group of groups) {
    expect(group.tagName, `${group.label} must retain semantic ul structure`).toBe("UL");
    expect(group.items, `${group.label} item count`).toHaveLength(group.expectedItems);
    for (const item of group.items) {
      expect(item.tagName, `${group.label} must contain only li elements`).toBe("LI");
      expect(item.visible, `${group.label}: ${item.text} must remain visible`).toBe(true);
      expect(item.text.length, `${group.label} content must remain readable`).toBeGreaterThan(0);
      expect(item.listStyleType, `${group.label}: ${item.text} must retain a visible semantic marker`).not.toBe("none");
      expect(item.markerColor, `${group.label}: ${item.text} marker must not be transparent`).not.toBe("rgba(0, 0, 0, 0)");
      expect(Number.parseFloat(item.markerFontSize), `${group.label}: ${item.text} marker must have rendered size`).toBeGreaterThan(0);
      expect(item.textRects.length, `${group.label}: ${item.text} must have rendered text geometry`).toBeGreaterThan(0);
      expect(item.markerReserve, `${group.label}: ${item.text} must reserve in-flow leading space for its own marker`).toBeGreaterThanOrEqual(8);
      expect(item.itemRect.left, `${group.label}: ${item.text} must remain inside the card`).toBeGreaterThanOrEqual(group.cardRect.left - 1);
      expect(item.itemRect.right, `${group.label}: ${item.text} must remain inside the card`).toBeLessThanOrEqual(group.cardRect.right + 1);
      expect(item.itemRect.top, `${group.label}: ${item.text} must remain inside the card`).toBeGreaterThanOrEqual(group.cardRect.top - 1);
      expect(item.itemRect.bottom, `${group.label}: ${item.text} must remain inside the card`).toBeLessThanOrEqual(group.cardRect.bottom + 1);
      for (const textRect of item.textRects) {
        expect(textRect.left, `${group.label}: ${item.text} text must stay inside its item`).toBeGreaterThanOrEqual(item.itemRect.left - 1);
        expect(textRect.right, `${group.label}: ${item.text} text must stay inside its item`).toBeLessThanOrEqual(item.itemRect.right + 1);
        expect(textRect.top, `${group.label}: ${item.text} text must stay inside its item`).toBeGreaterThanOrEqual(item.itemRect.top - 1);
        expect(textRect.bottom, `${group.label}: ${item.text} text must stay inside its item`).toBeLessThanOrEqual(item.itemRect.bottom + 1);
      }
    }
    for (let leftIndex = 0; leftIndex < group.items.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < group.items.length; rightIndex += 1) {
        for (const leftRect of group.items[leftIndex].textRects) {
          for (const rightRect of group.items[rightIndex].textRects) {
            expect(overlaps(leftRect, rightRect), `${group.label} item text must not collide`).toBe(false);
          }
        }
      }
    }
  }

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("system Chrome all-valid and mixed workflow stays loopback-only and stateless", async ({ page, context }, testInfo) => {
  const requests: string[] = [];
  const consoleErrors: string[] = [];
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(route.request().url());
    if (url.hostname !== "127.0.0.1" || url.port !== "3000") await route.abort("blockedbyclient");
    else await route.continue();
  });
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Validate, normalize, de-duplicate, and reconcile CRM contacts before import/i })).toBeVisible();
  await page.getByLabel("Choose synthetic contacts CSV").setInputFiles(fixture("all-valid.csv"));
  const allValidResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.origin === "http://127.0.0.1:3000"
      && url.pathname === "/api/process"
      && response.request().method() === "POST";
  });
  await page.getByRole("button", { name: "Process CSV" }).click();
  const allValidResponse = await allValidResponsePromise;
  console.log(`PROCESS_RESPONSE scenario=all-valid status=${allValidResponse.status()}`);
  expect(allValidResponse.status()).toBe(200);
  const allValidResultsHeading = page.getByRole("heading", { name: "Dry-run results" });
  await expect(allValidResultsHeading).toBeAttached();
  await expect(allValidResultsHeading).toBeFocused();
  await expect(page.getByText("2", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Northstar machine-import/ })).toHaveAttribute("aria-disabled", "false").catch(async () => {
    await expect(page.getByRole("link", { name: /Northstar machine-import/ })).not.toHaveAttribute("aria-disabled", "true");
  });
  await expect(page.getByRole("link", { name: /Safe exception CSV/ })).toHaveAttribute("aria-disabled", "true");

  const selector = page.getByLabel("Choose synthetic contacts CSV");
  const visibleFileControlFocus = () => selector.evaluate((input) => {
    const control = input.closest(".file-control");
    if (!(control instanceof HTMLElement)) throw new Error("Visible file control is missing.");
    const style = getComputedStyle(control);
    return {
      inputOwnsFocus: document.activeElement === input,
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      outlineOffset: style.outlineOffset,
    };
  });
  await selector.setInputFiles(fixture("mixed.csv"));
  await expect(selector).toBeFocused();
  const replacementFocus = await visibleFileControlFocus();
  console.log(`FOCUS_AFTER_REPLACEMENT ${JSON.stringify(replacementFocus)}`);
  expect(replacementFocus).toMatchObject({
    inputOwnsFocus: true,
    outlineStyle: "solid",
    outlineWidth: "3px",
    outlineColor: "rgb(224, 169, 59)",
    outlineOffset: "3px",
  });
  await expect(page.getByText("mixed.csv", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Dry-run results" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Northstar machine-import/ })).toHaveCount(0);
  const mixedResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.origin === "http://127.0.0.1:3000"
      && url.pathname === "/api/process"
      && response.request().method() === "POST";
  });
  await page.getByRole("button", { name: "Process CSV" }).click();
  const mixedResponse = await mixedResponsePromise;
  console.log(`PROCESS_RESPONSE scenario=mixed-replacement status=${mixedResponse.status()}`);
  expect(mixedResponse.status()).toBe(200);
  const mixedResultsHeading = page.getByRole("heading", { name: "Dry-run results" });
  await expect(mixedResultsHeading).toBeAttached();
  await expect(mixedResultsHeading).toBeFocused();

  for (const [label, filename] of [
    [/Northstar machine-import/, "mixed.northstar-import.csv"],
    [/Safe exception CSV/, "mixed.exceptions-safe.csv"],
    [/Reconciliation manifest/, "mixed.reconciliation.json"],
  ] as const) {
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: label }).click();
    const download = await downloadPromise;
    await download.saveAs(testInfo.outputPath(filename));
  }

  await page.screenshot({ path: testInfo.outputPath("workbench-1024x768.png"), fullPage: true });
  const noPageOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(noPageOverflow).toBe(true);
  const storage = await page.evaluate(async () => ({
    localStorage: Object.fromEntries(Object.entries(localStorage)),
    sessionStorage: Object.fromEntries(Object.entries(sessionStorage)),
    indexedDB: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
    serviceWorkers: (await navigator.serviceWorker.getRegistrations()).length,
    cookies: document.cookie,
  }));
  expect(storage.localStorage).toEqual({});
  expect(Object.keys(storage.sessionStorage).every((key) => key.startsWith("__next"))).toBe(true);
  expect(JSON.stringify(storage.sessionStorage)).not.toMatch(/SYN-|example\.(com|org|net)|Example Labs|Example Works/);
  expect({ ...storage, localStorage: undefined, sessionStorage: undefined }).toEqual({ localStorage: undefined, sessionStorage: undefined, indexedDB: 0, caches: 0, serviceWorkers: 0, cookies: "" });
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((request) => new URL(request).origin === "http://127.0.0.1:3000")).toBe(true);
  expect(consoleErrors).toEqual([]);

  await page.getByRole("button", { name: "Clear current run" }).click();
  await expect(selector).toBeFocused();
  const clearFocus = await visibleFileControlFocus();
  console.log(`FOCUS_AFTER_CLEAR ${JSON.stringify(clearFocus)}`);
  expect(clearFocus).toMatchObject({
    inputOwnsFocus: true,
    outlineStyle: "solid",
    outlineWidth: "3px",
    outlineColor: "rgb(224, 169, 59)",
    outlineOffset: "3px",
  });
  await expect(page.getByRole("heading", { name: "Dry-run results" })).toHaveCount(0);

  const foreign = await context.request.post("/api/process", {
    headers: { origin: "http://evil.example", "content-type": "text/csv", "x-source-filename-b64": "eC5jc3Y" },
    data: "x",
  });
  expect(foreign.status()).toBe(403);
  fs.writeFileSync(testInfo.outputPath("loopback-requests.json"), `${JSON.stringify({ requests, all_loopback: true, foreign_origin_status: foreign.status() }, null, 2)}\n`, "utf8");
  fs.writeFileSync(testInfo.outputPath("browser-storage.json"), `${JSON.stringify(storage, null, 2)}\n`, "utf8");
  fs.writeFileSync(testInfo.outputPath("console-errors.json"), `${JSON.stringify(consoleErrors, null, 2)}\n`, "utf8");
});
