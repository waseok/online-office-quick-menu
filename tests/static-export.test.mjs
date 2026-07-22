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

test("opens management in a new tab without replacing the Notion embed", async () => {
  const page = await readFile(new URL("app/page.tsx", projectRoot), "utf8");

  assert.match(page, /href="\?manage=1&action=add"\s+target="wasukQuickMenuManager"/);
  assert.match(page, /href="\?manage=1"\s+target="wasukQuickMenuManager"/);
  assert.doesNotMatch(page, /window\.location\.href\s*=\s*url\.href/);
});

test("synchronizes browser state between the manager tab and Notion embed", async () => {
  const page = await readFile(new URL("app/page.tsx", projectRoot), "utf8");

  assert.match(page, /wasuk-quick-menu:request-state/);
  assert.match(page, /wasuk-quick-menu:sync-state/);
  assert.match(page, /event\.origin !== window\.location\.origin/);
  assert.match(page, /window\.opener\.postMessage/);
});
