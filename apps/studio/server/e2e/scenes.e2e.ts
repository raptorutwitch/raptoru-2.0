import { expect, test } from '@playwright/test';

// Studio › Scènes OBS (docs/OBS_SCENES.md) on the Lab stack (no OBS: the page says so and still edits the registry).
// The built-in scenes are listed with their allowed effects; a switch, a new scene by name, saving, then the original
// values back.

const STUDIO = { 'x-raptoru-studio': '1', 'content-type': 'application/json' };

test('the scene capabilities: built-in list, edit a switch, add a scene, save, back to the originals', async ({
  page,
  request,
}) => {
  await page.goto('/?p=scenes');
  const row = (name: string) =>
    page.locator('.scn-t tbody tr', { hasText: name });
  await expect(row('Scène Fullscreen')).toContainText(
    'Creepy, BRB, FX Cam, Couleur Cam',
  );
  await expect(row('Just Chatting')).toContainText('Creepy');
  await expect(row('Waiting screen')).toContainText('aucun effet');
  await expect(row('Scène Dofus')).toContainText(
    'Creepy, BRB, FX Cam, Couleur Cam',
  );
  await expect(page.locator('#tab-scenes .d-head')).toContainText(
    'OBS non connecté',
  );

  // Just Chatting: no screen effect any more → no effect at all.
  await row('Just Chatting')
    .getByRole('switch', { name: 'Effets écran — Just Chatting' })
    .click();
  await expect(row('Just Chatting')).toContainText('aucun effet');
  await page
    .getByRole('textbox', { name: 'Nom de la scène' })
    .fill('Scène Test');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(row('Scène Test')).toContainText('aucun effet');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toHaveCount(
    0,
  );

  const saved = (await (
    await request.get('/api/scenes', { headers: STUDIO })
  ).json()) as { scenes: { name: string; screenEffects: boolean }[] };
  expect(
    saved.scenes.find((s) => s.name === 'Just Chatting')?.screenEffects,
  ).toBe(false);
  expect(saved.scenes.map((s) => s.name)).toContain('Scène Test');

  await page.getByRole('button', { name: 'Valeurs d’origine' }).click();
  await page.locator('dialog.d-dlg[open] [data-yes]').click();
  await expect(row('Scène Test')).toHaveCount(0);
  await expect(row('Just Chatting')).toContainText('Creepy');
});
