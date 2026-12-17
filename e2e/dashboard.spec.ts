import { expect, test } from '@playwright/test';
import { createBusiness, currentBusinessId, startBusinessSetup } from './helpers';

const headers = { 'x-client-kind': 'web' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

test('a custom date range shows the dashboard for just those days', async ({ page }) => {
  await startBusinessSetup(page);
  await createBusiness(page, 'Custom Range Studio');

  // Expenses on the 5th, 6th, 20th and 21st of the first month of last financial year, which is always past.
  const base = `/api/v1/businesses/${await currentBusinessId(page)}`;
  const business = (await (await page.request.get(base, { headers })).json()) as { current_financial_year: { start: string } };
  const [fyYear, month] = business.current_financial_year.start.split('-').map(Number) as [number, number];
  const year = fyYear - 1;
  const iso = (day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dayButton = (day: number) => page.getByRole('button', { name: `${day} ${MONTHS[month - 1]} ${year}`, exact: true });
  const categories = (await (await page.request.get(`${base}/expense-categories`, { headers })).json()) as { id: string }[];
  for (const [day, amount] of [
    [5, 1_000],
    [6, 2_000],
    [20, 4_000],
    [21, 8_000],
  ] as const) {
    const expense = await page.request.post(`${base}/expenses`, {
      headers,
      data: {
        expense_date: iso(day),
        supplier: 'Range Test Supplies',
        category_id: categories[0]!.id,
        gross_amount: amount,
        gst_treatment: 'no_gst',
        payment_method: 'business_account',
        classification: 'business',
      },
    });
    expect(expense.ok(), await expense.text()).toBeTruthy();
  }

  await page.goto('/#/dashboard');
  const expenses = page
    .getByRole('main')
    .getByText('Expenses', { exact: true })
    .first() // the figure card; the chart's legend says Expenses too
    .locator('xpath=ancestor::div[contains(@class, "mantine-Paper-root")][1]');
  const period = page.getByRole('combobox', { name: 'Period' });
  await period.click();
  await page.getByRole('option', { name: 'Last financial year' }).click();
  await expect(expenses).toContainText('$150.00');

  // A custom range starts from the period shown; picking one date changes nothing yet.
  await period.click();
  await page.getByRole('option', { name: 'Custom range' }).click();
  const range = page.getByRole('button', { name: 'Custom date range' });
  const before = await range.textContent();
  await range.click();
  await dayButton(8).click();
  await page.keyboard.press('Escape');
  await expect(range).toHaveText(before ?? '');
  await expect(expenses).toContainText('$150.00');

  // Both dates picked: the dashboard asks for exactly those days, and shows the two expenses inside them.
  await range.click();
  await dayButton(6).click();
  const request = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith('/dashboard'));
  await dayButton(20).click();
  const asked = new URL((await request).url()).searchParams;
  expect([asked.get('from'), asked.get('to')]).toEqual([iso(6), iso(20)]);
  await expect(expenses).toContainText('$60.00');
  await expect(range).not.toHaveText(before ?? '');

  // A single day.
  await range.click();
  await dayButton(21).click();
  await dayButton(21).click();
  await expect(expenses).toContainText('$80.00');
});
