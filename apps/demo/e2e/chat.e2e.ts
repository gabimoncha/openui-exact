// The chat: the Dashboard scenario plays fixtures/streams/dashboard.jsonl
// (Codex CLI's reply, about 4 s), its weekday button sends a follow-up, and
// the edit-patch recording merges into the page it edits.
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test('a scenario streams, and its send to the assistant plays the follow-up edit', async ({ app, screen }) => {
  await app.open('/');
  await screen.getByTestId('demo-scenario-dashboard').tap();

  await expect(screen.getByTestId('default-1:prompt')).toContainText('A sales dashboard for a coffee roaster');
  // The KPI cards land well before the button at the end of the reply.
  await expect(screen.getByTestId('default-1:revenueKpi')).toBeVisible();
  await expect(screen.getByTestId('demo-status')).not.toContainText('done');

  await expect(screen.getByTestId('demo-status')).toContainText('done', { timeout: 15_000 });
  await screen.getByTestId('default-1:weekdayButton').tap();
  await expect(screen.getByTestId('default-2:prompt')).toContainText('sales by weekday', { timeout: 5_000 });
  await expect(screen.getByTestId('default-1:status')).toContainText('edited below');
  await expect(screen.getByTestId('default-2:weekdaySales')).toBeVisible({ timeout: 15_000 });
  // The added chart alone would also pass if the patch replaced the whole page.
  await expect(screen.getByTestId('default-2:revenueKpi')).toBeVisible();
  await expect(screen.getByTestId('default-2:weekdayButton')).toHaveCount(0);
});
