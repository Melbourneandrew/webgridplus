import { test, expect } from "@playwright/test";

test("home page loads and shows game", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Webgrid+");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/wgp-favicon.png?v=2");
  await expect(page.getByRole("heading", { name: "Play Webgrid+" })).toBeVisible();
  await expect(page.getByText("00:60", { exact: true })).toBeVisible();
  await expect(page.getByText("Welcome to Webgrid+")).not.toBeVisible();
  await expect(page.getByRole("link", { name: "Regular" })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Blitz" })).toHaveCount(1);
  await expect(page.getByText(/Score/i)).not.toBeVisible();
  await expect(page.getByRole("link", { name: "Regular" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Play" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Webgrid+" }).hover();
  await expect(page.getByRole("link", { name: "Webgrid+" })).toHaveCSS("text-decoration-line", "none");
  await page.getByRole("link", { name: "Regular" }).hover();
  await expect(page.getByRole("link", { name: "Regular" })).toHaveCSS("text-decoration-line", "none");
});

test("play route is canonical and legacy game links redirect", async ({ page }) => {
  await page.goto("/play?mode=blitz");
  await expect(page.getByRole("link", { name: "Play" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Blitz" })).toHaveAttribute("aria-current", "page");

  await page.goto("/game?mode=regular");
  await expect(page).toHaveURL(/\/play\?mode=regular$/);
});

test("game mode is synchronized with the URL", async ({ page }) => {
  await page.goto("/?mode=blitz");
  await expect(page.getByRole("link", { name: "Blitz" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("link", { name: "Regular" }).click();
  await expect(page).toHaveURL(/\?mode=regular$/);
  await expect(page.getByRole("link", { name: "Regular" })).toHaveAttribute("aria-current", "page");

  await page.goBack();
  await expect(page.getByRole("link", { name: "Blitz" })).toHaveAttribute("aria-current", "page");
});

test("misclick flashes only the clicked cell red", async ({ page }) => {
  await page.goto("/");
  const grid = page.getByLabel("Game grid");
  const misclickedCell = grid.getByRole("button").first();
  const otherCell = grid.getByRole("button").nth(1);

  await misclickedCell.click();
  await expect(misclickedCell).toHaveClass(/bg-red-600/);
  await expect(otherCell).not.toHaveClass(/bg-red-600/);
  await expect(grid).not.toHaveClass(/bg-red-600/);
  await expect(misclickedCell).not.toHaveClass(/bg-red-600/, { timeout: 1000 });
});

test("uses a compact 12 by 12 grid on small displays", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await page.goto("/");
  const grid = page.getByLabel("Game grid");
  await expect(grid).toHaveAttribute("data-grid-size", "12");
  await expect(grid.getByRole("button")).toHaveCount(144);
});

test("uses a 30 by 30 grid and dark hover feedback on large displays", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const grid = page.getByLabel("Game grid");
  await expect(grid).toHaveAttribute("data-grid-size", "30");
  await expect(grid.getByRole("button")).toHaveCount(900);
  await expect(grid.getByRole("button").first()).toHaveClass(/hover:bg-black\/20/);
});

test("leaderboard renders", async ({ page }) => {
  await page.goto("/leaderboard");
  await expect(page).toHaveTitle("Leaderboard | Webgrid+");
  await expect(page.getByRole("heading", { name: /Leaderboard/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Regular" })).toHaveAttribute("aria-current", "page");
});

test("account pages have descriptive titles", async ({ page }) => {
  await page.goto("/login");
  await expect(page).toHaveTitle("Log in | Webgrid+");

  await page.goto("/signup");
  await expect(page).toHaveTitle("Sign up | Webgrid+");
});

test("signing up logs the user in immediately and persists the session", async ({ page }) => {
  const uniqueId = Date.now();
  const email = `signup-${uniqueId}@example.com`;
  const displayName = `Test ${uniqueId}`;

  await page.goto("/signup");
  await page.getByLabel("Display name").fill(displayName);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/play$/);
  await expect(page.getByRole("link", { name: "Profile" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in" })).toHaveCount(0);

  // Production Next.js prefetches links. Logout must be a POST button so an
  // idle authenticated page cannot revoke its own session.
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("link", { name: "Profile" })).toBeVisible();

  const cookies = await page.context().cookies();
  const accessCookie = cookies.find(({ name }) => name === "wgp_access");
  const refreshCookie = cookies.find(({ name }) => name === "wgp_refresh");
  expect(accessCookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  expect(refreshCookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  expect((accessCookie?.expires ?? 0) - Date.now() / 1000).toBeLessThanOrEqual(15 * 60);
  expect((refreshCookie?.expires ?? 0) - Date.now() / 1000).toBeGreaterThan(29 * 24 * 60 * 60);

  await page.reload();
  await expect(page.getByRole("link", { name: "Profile" })).toBeVisible();

  const gameResponse = await page.request.post("/api/games", {
    headers: { cookie: `wgp_access=${accessCookie?.value}` },
    data: { gameType: "regular", ntpm: 100, bps: 1.23 },
  });
  expect(gameResponse.status()).toBe(200);
  expect(await gameResponse.json()).toEqual(
    expect.objectContaining({ playedGameId: expect.any(Number) }),
  );

  await page.getByRole("link", { name: "Leaderboard" }).click();
  const row = page.getByRole("row").filter({ hasText: displayName });
  await expect(row).toContainText("1.23");

  await page.context().clearCookies({ name: "wgp_access" });
  await expect(page.context().cookies()).resolves.toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "wgp_refresh" })]),
  );
  await page.reload();
  await expect(page.getByRole("link", { name: "Profile" })).toBeVisible();
  await expect(page.context().cookies()).resolves.toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "wgp_access", httpOnly: true })]),
  );
});

test("an existing account can log in, upload a picture and log out", async ({ request }) => {
  const account = { email: `auth-${crypto.randomUUID()}@example.test`, password: "test-only-passphrase", displayName: "Staging smoke" };
  expect((await request.post("/api/auth/signup", { data: account })).ok()).toBeTruthy();
  expect((await request.post("/api/auth/logout")).ok()).toBeTruthy();
  expect((await request.post("/api/profile/picture")).status()).toBe(401);
  expect((await request.post("/api/auth/login", { data: { ...account, password: "incorrect" } })).status()).toBe(400);
  expect((await request.post("/api/auth/login", { data: account })).ok()).toBeTruthy();
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xK9sAAAAASUVORK5CYII=", "base64");
  const upload = await request.post("/api/profile/picture", { multipart: {
    file: { name: "smoke.png", mimeType: "image/png", buffer: bytes },
  }});
  expect(upload.status()).toBe(200);
  const { pictureUrl } = await upload.json() as { pictureUrl: string };
  const picture = await request.get(pictureUrl);
  expect(picture.headers()["content-type"]).toBe("image/png");
  expect(await picture.body()).toEqual(bytes);
  expect((await request.post("/api/auth/logout")).ok()).toBeTruthy();
});

test("overlapping refresh requests keep the same browser session", async ({ request }) => {
  const signup = await request.post("/api/auth/signup", {
    data: { email: `parallel-${crypto.randomUUID()}@example.test`, password: "synthetic-password", displayName: "Parallel smoke" },
  });
  expect(signup.status()).toBe(200);
  const original = (await request.storageState()).cookies.find(c => c.name === "wgp_refresh")!;
  const responses = await Promise.all(Array.from({ length: 4 }, () => request.get("/api/auth/refresh?returnTo=/play", {
    headers: { Cookie: `wgp_refresh=${original.value}` }, maxRedirects: 0,
  })));
  const successors = new Set<string>();
  const accessTokens = new Set<string>();
  for (const response of responses) {
    expect(response.status()).toBe(307);
    expect(new URL(response.headers().location, response.url()).pathname).toBe("/play");
    for (const [name, bucket] of [["wgp_refresh", successors], ["wgp_access", accessTokens]] as const) {
      const pair = response.headersArray().filter(h => h.name.toLowerCase() === "set-cookie")
        .map(h => h.value.split(";")[0]).find(pair => pair.startsWith(name + "="));
      expect(Boolean(pair && pair.length > name.length + 1)).toBeTruthy();
      bucket.add(pair!);
    }
  }
  expect(successors.size).toBe(1);
  expect(accessTokens.size).toBe(1);
});

test("concurrent refresh retries converge and stop after the grace period", async ({ request }) => {
  test.setTimeout(45_000);
  const signup = await request.post("/api/auth/signup", { data: {
    email: `rotation-${crypto.randomUUID()}@example.test`, password: "test-only-passphrase", displayName: "Rotation test",
  }});
  expect(signup.ok()).toBe(true);
  const original = (await request.storageState()).cookies.find(({ name }) => name === "wgp_refresh")!;
  const retry = (value: string) => request.get("/api/auth/refresh?returnTo=/play", {
    headers: { cookie: `wgp_refresh=${value}` }, maxRedirects: 0,
  });
  const results = await Promise.all(Array.from({ length: 5 }, () => retry(original.value)));
  const pairs = results.map((res) => {
    expect(new URL(res.headers().location).pathname).toBe("/play");
    return res.headersArray().filter(({ name }) => name.toLowerCase() === "set-cookie")
      .map(({ value }) => value.split(";")[0]).sort();
  });
  expect(pairs[0]).toHaveLength(2);
  for (const pair of pairs) expect(pair).toEqual(pairs[0]);
  const successor = pairs[0].find((cookie) => cookie.startsWith("wgp_refresh="))!.slice("wgp_refresh=".length);
  expect(successor).not.toBe(original.value);

  // Wait until the original token's 10s retry window closes; replays do not
  // extend it. Explicit cookies mimic independent clients and Worker isolates.
  await expect.poll(async () => new URL((await retry(original.value)).headers().location).pathname,
    { timeout: 17_000, intervals: [1000] }).toBe("/login");
  expect(new URL((await retry(successor)).headers().location).pathname).toBe("/play");
  // A logout racing the latest rotation may carry its immediate predecessor.
  expect((await request.post("/api/auth/logout", { headers: { cookie: `wgp_refresh=${successor}` } })).ok()).toBe(true);
  expect(new URL((await retry(successor)).headers().location).pathname).toBe("/login");
});

test("a delayed invalid refresh preserves the current cookies until explicit logout", async ({
  request,
}) => {
  const signup = await request.post("/api/auth/signup", {
    data: {
      email: `delayed-${crypto.randomUUID()}@example.test`,
      password: "synthetic-test-passphrase",
      displayName: "Delayed refresh",
    },
  });
  expect(signup.ok()).toBe(true);

  const authCookies = async () => {
    const { cookies } = await request.storageState();
    return new Map(
      cookies
        .filter(({ name }) => name === "wgp_access" || name === "wgp_refresh")
        .map(({ name, value }) => [name, value]),
    );
  };
  const original = (await authCookies()).get("wgp_refresh");
  expect(Boolean(original)).toBe(true);
  const refreshPath = "/api/auth/refresh?returnTo=/play";
  // Two successful rotations put the original outside the predecessor retry window.
  for (let index = 0; index < 2; index++) {
    const rotation = await request.get(refreshPath, { maxRedirects: 0 });
    expect(rotation.status()).toBe(307);
    expect(new URL(rotation.headers().location).pathname).toBe("/play");
  }
  const current = await authCookies();
  expect(current.size).toBe(2);
  expect(current.get("wgp_refresh") !== original).toBe(true);

  const delayed = await request.get(refreshPath, {
    headers: { cookie: `wgp_refresh=${original}` },
    maxRedirects: 0,
  });
  expect(delayed.status()).toBe(307);
  expect(new URL(delayed.headers().location).pathname).toBe("/login");
  expect(delayed.headersArray().some(({ name }) => name.toLowerCase() === "set-cookie")).toBe(false);
  const afterDelay = await authCookies();
  for (const [name, value] of current) {
    expect(afterDelay.get(name) === value).toBe(true);
  }

  expect((await request.post("/api/auth/logout")).ok()).toBe(true);
  expect((await authCookies()).size).toBe(0);
});
