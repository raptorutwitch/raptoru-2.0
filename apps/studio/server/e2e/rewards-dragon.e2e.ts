import { expect, test } from '@playwright/test';

// « Couleur Dragon » in Studio › Récompenses Twitch (docs/DRAGON_OVERLAY.md § 11.4.1): the shared cooldown is shown on
// the reward's panel and edited there through Studio's own number box (Electron has no window.prompt); the value is
// the Dragon module's setting in the Core, the one the extension reads.

const H = { 'x-raptoru-studio': '1', 'content-type': 'application/json' };

test('Couleur Dragon: the shared cooldown on the reward panel, edited in Studio’s own box, saved in the Core', async ({
  page,
}) => {
  const cooldown = async () =>
    (
      (await (
        await page.request.get('/api/module-settings', { headers: H })
      ).json()) as { settings: { key: string; value: number }[] }
    ).settings.find((s) => s.key === 'dragon.cooldown_s')?.value;
  expect(await cooldown()).toBe(300);
  await page.goto('/?p=channel-points');
  const tab = page.locator('#tab-channel-points');
  const load = tab.locator('[data-lab-catalog]');
  if (await load.count()) await load.click();
  await tab.getByRole('button', { name: 'Ouvrir « Couleur Dragon »' }).click();
  const fiche = page.locator('dialog.rwf-drawer');
  await expect(fiche).toContainText('Cooldown partagé : 5 min');
  await fiche.getByRole('button', { name: 'Modifier le cooldown…' }).click();
  const box = page.locator('dialog.d-dlg[open]', {
    hasText: 'Cooldown partagé',
  });
  const input = box.locator('[data-n]');
  await expect(input).toHaveValue('300');
  // Out of bounds: the box keeps the hand, nothing is saved.
  await input.fill('-5');
  await box.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(box).toBeVisible();
  // Enter validates.
  await input.fill('90');
  await input.press('Enter');
  await expect(fiche).toContainText('Cooldown partagé : 1 min 30 s');
  expect(await cooldown()).toBe(90);
  // Escape cancels.
  await fiche.getByRole('button', { name: 'Modifier le cooldown…' }).click();
  await input.fill('10');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  expect(await cooldown()).toBe(90);
  await page.request.post('/api/module-settings', {
    headers: H,
    data: { key: 'dragon.cooldown_s', value: 300 },
  });
});
