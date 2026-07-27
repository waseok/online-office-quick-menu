import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const projectRoot = new URL("../", import.meta.url);

test("exports the quick menu as a static site", async () => {
  const html = await readFile(new URL("out/index.html", projectRoot), "utf8");

  assert.match(html, /온라인교무실 나의 퀵메뉴/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
  await access(new URL("out/.nojekyll", projectRoot));
});

test("keeps the GitHub Pages base path in the production config", async () => {
  const config = await readFile(new URL("next.config.ts", projectRoot), "utf8");
  const workflow = await readFile(
    new URL(".github/workflows/deploy-pages.yml", projectRoot),
    "utf8",
  );

  assert.match(config, /\/online-office-quick-menu/);
  assert.match(config, /output:\s*["']export["']/);
  assert.match(workflow, /actions\/deploy-pages@v4/);
  assert.match(workflow, /path:\s*out/);
});

test("keeps compact management inside the Notion storage context", async () => {
  const page = await readFile(new URL("app/page.tsx", projectRoot), "utf8");

  assert.match(page, /href="\?compact=add"/);
  assert.match(page, /href="\?compact=manage"/);
  assert.doesNotMatch(page, /href="\?compact=(?:add|manage)"\s+target=/);
  assert.match(page, /function CompactManager/);
  assert.doesNotMatch(page, /pendingDeleteId|window\.confirm\(`‘\$\{selectedItem\.title\}/);
  assert.match(page, /onClick=\{deleteSelected\}>삭제<\/button>/);

  const styles = await readFile(new URL("app/globals.css", projectRoot), "utf8");
  assert.doesNotMatch(styles, /\.compact-manage \.compact-delete\s*\{\s*display:\s*none/);
  assert.match(styles, /\.embed-shell[^}]*align-items:\s*flex-end/);
});

test("synchronizes browser state between the manager tab and Notion embed", async () => {
  const page = await readFile(new URL("app/page.tsx", projectRoot), "utf8");

  assert.match(page, /wasuk-quick-menu:request-state/);
  assert.match(page, /wasuk-quick-menu:sync-state/);
  assert.match(page, /event\.origin !== window\.location\.origin/);
  assert.match(page, /window\.opener\.postMessage/);
});

test("loads today's Waesok Elementary School meal from NEIS", async () => {
  const page = await readFile(new URL("app/page.tsx", projectRoot), "utf8");
  const styles = await readFile(new URL("app/globals.css", projectRoot), "utf8");

  assert.match(page, /NEIS_OFFICE_CODE = "J10"/);
  assert.match(page, /NEIS_SCHOOL_CODE = "7681108"/);
  assert.match(page, /open\.neis\.go\.kr\/hub\/mealServiceDietInfo/);
  assert.match(page, /function MealBar/);
  assert.match(page, /<MealBar \/>/);
  assert.match(styles, /@media \(min-height: 94px\)[^{]*\{\s*\.meal-bar\s*\{\s*display:\s*flex/);
});
