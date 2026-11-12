import { expect, type Locator, type Page } from "@playwright/test";
import { expectStableHeight } from "./settled";

// The shell keeps a hidden copy of the other layout's sidebar mounted, so every locator here
// picks the visible match.
function visibleTestId(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true }).first();
}

export function scheduledHeader(page: Page): Locator {
  return visibleTestId(page, "sidebar-status-group-scheduled");
}

export function scheduledRow(page: Page, serverId: string, scheduleId: string): Locator {
  return visibleTestId(page, `sidebar-scheduled-row-${serverId}:${scheduleId}`);
}

export function scheduledHoverCard(page: Page, serverId: string, scheduleId: string): Locator {
  return page.getByTestId(`sidebar-scheduled-hover-card-${serverId}:${scheduleId}`);
}

export function scheduleFormSheet(page: Page): Locator {
  return page.getByTestId("schedule-form-sheet");
}

export async function expectScheduleFormSheetOpen(page: Page): Promise<void> {
  const sheet = scheduleFormSheet(page);
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await expectStableHeight(sheet);
}

/**
 * Waits for the schedule's row to load, then opens the Scheduled drawer. The drawer starts
 * collapsed, with its rows mounted but hidden, and remembers being open across reloads.
 */
export async function expandScheduledToRow(
  page: Page,
  serverId: string,
  scheduleId: string,
): Promise<Locator> {
  await expect(
    page.getByTestId(`sidebar-scheduled-row-${serverId}:${scheduleId}`).first(),
  ).toBeAttached({
    timeout: 30_000,
  });
  const header = scheduledHeader(page);
  await expect(header).toBeVisible({ timeout: 30_000 });
  const rows = page.getByTestId("sidebar-scheduled-rows-scroll").filter({ visible: true });
  if ((await rows.count()) === 0) await header.click();
  const row = scheduledRow(page, serverId, scheduleId);
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

export async function openScheduleEditSheet(
  page: Page,
  serverId: string,
  scheduleId: string,
): Promise<void> {
  const row = await expandScheduledToRow(page, serverId, scheduleId);
  await row.click();
  await expectScheduleFormSheetOpen(page);
}

/** Hovers a row to show its hover card. Desktop only. */
export async function showScheduledHoverCard(
  page: Page,
  serverId: string,
  scheduleId: string,
): Promise<Locator> {
  const row = await expandScheduledToRow(page, serverId, scheduleId);
  const card = scheduledHoverCard(page, serverId, scheduleId);
  // A row that shifts under the pointer while the sidebar settles ends the hover, and the card
  // then stays hidden. Leave and hover again until it shows.
  await expect(async () => {
    await page.mouse.move(0, 0);
    await row.hover();
    await expect(card).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  return card;
}

/** The header's + only renders while the header is hovered on web. */
export async function openNewScheduleSheetFromSidebar(page: Page): Promise<void> {
  const header = scheduledHeader(page);
  await expect(header).toBeVisible({ timeout: 30_000 });
  await header.hover();
  await visibleTestId(page, "sidebar-scheduled-new").click();
  await expectScheduleFormSheetOpen(page);
}
