import { expect, type Page } from '@playwright/test';
export async function verifyNetlibsRichText(page: Page) {
	const editor = page.getByRole('region', { name: 'Editor' }).locator('[contenteditable="true"]');
	await expect(editor).toHaveText('Hello rich text', { timeout: 20_000 });
	await editor.fill('Edited document');
	await expect(page.getByRole('region', { name: 'Preview' })).toHaveText('Edited document');
	await expect(page.getByLabel('Saved document')).toContainText('Edited document');
}
