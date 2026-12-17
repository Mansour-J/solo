import { expect, test } from '@playwright/test';
import { createBusiness, currentBusinessId, openFromSidebar, startBusinessSetup } from './helpers';

const headers = { 'x-client-kind': 'web' };

interface Year {
  label: string;
  items: { kind: string; title: string; detail: string; status: string }[];
}

test('key dates show a whole year, passed dates apart from the ones ahead', async ({ page }) => {
  await startBusinessSetup(page);
  await createBusiness(page, 'Key Dates Studio');

  // GST-registered since before last financial year, with $1,000 + GST of sales early in it and the
  // GST never paid: that return is overdue, whatever today is.
  const base = `/api/v1/businesses/${await currentBusinessId(page)}`;
  const business = (await (await page.request.get(base, { headers })).json()) as Record<string, unknown> & {
    current_financial_year: { start: string; end: string };
  };
  const [fyYear, month, day] = business.current_financial_year.start.split('-') as [string, string, string];
  const lastStart = `${Number(fyYear) - 1}-${month}-${day}`;
  const registered = await page.request.put(base, {
    headers,
    data: {
      ...business,
      gst_registered: true,
      gst_number: '49091850',
      gst_registered_from: `${Number(fyYear) - 2}-${month}-${day}`,
      gst_period: 'two_monthly',
    },
  });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  const income = await page.request.post(`${base}/income`, {
    headers,
    data: {
      income_date: lastStart,
      payer: 'Market stall',
      income_type: 'sales',
      gross_amount: 115_000,
      gst_treatment: 'standard',
      payment_method: 'cash',
    },
  });
  expect(income.ok(), await income.text()).toBeTruthy();
  const year = async (date?: string) =>
    (await (await page.request.get(`${base}/key-dates/year${date ? `?date=${date}` : ''}`, { headers })).json()) as Year;
  const thisYear = await year();
  const lastYear = await year(lastStart);
  const overdue = lastYear.items.find((i) => i.status === 'overdue');
  expect(overdue, JSON.stringify(lastYear)).toBeDefined();

  // This year: today sits between what's passed and what's ahead; the year end is ahead.
  await openFromSidebar(page, 'Key dates');
  await expect(page.getByRole('heading', { name: 'Key dates', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: thisYear.label })).toBeVisible();
  const entry = (text: string) => page.locator('.mantine-Timeline-item').filter({ hasText: text });
  await expect(entry('Today')).toBeVisible();
  const yearEnd = entry('Then make your yearly report');
  await expect(yearEnd).toBeVisible();
  await expect(yearEnd.locator('[data-passed]')).toHaveCount(0);

  // Last year: all passed, the unpaid GST return still overdue, and nothing before the books.
  await page.getByRole('button', { name: 'Previous year' }).click();
  await expect(page.getByRole('heading', { name: lastYear.label })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous year' })).toBeDisabled();
  await expect(entry('Today')).toHaveCount(0);
  const unpaid = entry(overdue!.detail);
  await expect(unpaid.getByText('Overdue', { exact: true })).toBeVisible();
  await expect(unpaid).toContainText('$150.00 still to pay');
  await expect(unpaid.locator('[data-passed]')).toHaveCount(1);
  await expect(entry('Then make your yearly report').getByText('Passed', { exact: true })).toBeVisible();

  // Next year is the last one, all ahead; This year comes back.
  await page.getByRole('button', { name: 'This year' }).click();
  await expect(page.getByRole('heading', { name: thisYear.label })).toBeVisible();
  await page.getByRole('button', { name: 'Next year' }).click();
  await expect(page.getByRole('button', { name: 'Next year' })).toBeDisabled();
  await expect(page.locator('.mantine-Timeline-item [data-passed]')).toHaveCount(0);

  // Each date opens the page that deals with it.
  await page.getByRole('button', { name: 'This year' }).click();
  await yearEnd.getByRole('link', { name: 'Financial year ends' }).click();
  await expect(page).toHaveURL(/#\/year-end/);
});
