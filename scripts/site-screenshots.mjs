#!/usr/bin/env node
// Regenerates the product page's tour (site/img/tour): every screen as <name>.webp (desktop) and
// <name>-phone.webp, taken from the app's own demo business, whose records are all made up.
//
//   npm run site:screenshots [-- name …]      (names: only those screens)
//
// It resets the demo business, so point it at a throwaway data folder, never your own books:
//   cargo run --manifest-path services/local/Cargo.toml -- --data-dir <an empty folder>
//   VITE_DEV_API_PROXY=<its URL> npm run dev
//
// Each screen here has a slide in site/index.html ("tour"); the script checks that they match.
/* global document, Image, window */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from '@playwright/test';

const WORKERS = 6;
const base = (process.env.SNAP_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) {
  console.error(`Refusing to run on ${base}: this script only runs against a local stack.`);
  process.exit(2);
}
const outDir = fileURLToPath(new URL('../site/img/tour/', import.meta.url));

/** The GST return that's ready to file: the second one, after the period still in progress. */
const openReturn = (page) =>
  page
    .getByRole('button', { name: /return figures/i })
    .nth(1)
    .click();

/** An expense part-way through being added. */
async function fillExpense(page) {
  await page.getByLabel('Amount paid').fill('172.50');
  await page.getByLabel('Supplier').fill('Stationery shop');
  await page.getByLabel('Description').fill('Printer ink and paper');
}

/** name: [route, options]. Taken in this order; `first` screens come before the demo exists. */
const SCREENS = {
  welcome: ['/welcome', { first: true }],
  onboarding: ['/onboarding', { first: true }],
  dashboard: ['/dashboard'],
  'dashboard-dark': ['/dashboard', { dark: true }],
  invoices: ['/invoices'],
  invoice: ['/invoices/{invoice}'],
  'invoice-new': ['/invoices/{draft}/edit'],
  recurring: ['/invoices/recurring'],
  quotes: ['/quotes'],
  quote: ['/quotes/{quote}'],
  customers: ['/customers'],
  customer: ['/customers/{customer}'],
  income: ['/income'],
  expenses: ['/expenses'],
  'expense-new': ['/expenses?new=1', { act: fillExpense }],
  mileage: ['/mileage'],
  'mileage-report': ['/mileage?tab=report'],
  gst: ['/gst'],
  'gst-figures': ['/gst', { act: openReturn }],
  'income-tax': ['/income-tax'],
  'key-dates': ['/key-dates'],
  'year-end': ['/year-end'],
  assets: ['/year-end?tab=assets'],
  'home-office': ['/year-end?tab=home-office'],
  'opening-balances': ['/year-end?tab=opening'],
  reports: ['/reports'],
  'balance-sheet': ['/reports?report=balance_sheet'],
  statement: ['/reports?report=statement_of_account&customer={customer}'],
  insights: ['/insights'],
  allocations: ['/allocations'],
  'allocation-review': ['/allocations?review={allocation}'],
  'allocation-history': ['/allocations?tab=history'],
  'allocation-spending': ['/allocations?tab=spending'],
  'allocation-rules': ['/allocations?tab=rules'],
  'allocation-destinations': ['/allocations?tab=destinations'],
  guide: ['/guide'],
  health: ['/settings/health'],
  'settings-business': ['/settings/business'],
  'settings-invoicing': ['/settings/invoicing'],
  'settings-expenses': ['/settings/expenses'],
  'settings-mileage': ['/settings/mileage'],
  activity: ['/settings/activity'],
  businesses: ['/settings/businesses'],
  profile: ['/settings/profile'],
  preferences: ['/settings/preferences'],
  email: ['/settings/email'],
  data: ['/settings/data'],
  status: ['/settings/status'],
  about: ['/settings/about'],
  licence: ['/settings/licence'],
};

const only = process.argv.slice(2);
const unknown = only.filter((n) => !SCREENS[n]);
if (unknown.length) {
  console.error(`Unknown screen ${unknown.join(', ')}. Screens: ${Object.keys(SCREENS).join(' ')}`);
  process.exit(2);
}
const problems = [];
const browser = await chromium.launch();
const contextFor = (phone, dark) =>
  browser.newContext({
    ...(phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }),
    deviceScaleFactor: phone ? 2 : 1,
    colorScheme: dark ? 'dark' : 'light',
  });

const setup = await contextFor(false, false);
async function call(method, path, data) {
  const response = await setup.request.fetch(`${base}/api/v1${path}`, { method, data, headers: { 'x-client-kind': 'web' } });
  if (!response.ok()) throw new Error(`${method} ${path} failed (${response.status()}): ${await response.text()}`);
  return response.status() === 204 ? null : response.json();
}

/** Encodes a PNG as WebP with the browser, so nothing has to be installed. */
const encoder = await setup.newPage();
async function save(file, png) {
  const url = await encoder.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', 0.82);
  }, png.toString('base64'));
  writeFileSync(`${outDir}${file}.webp`, Buffer.from(url.split(',')[1], 'base64'));
}

async function take(context, name, ids, phone) {
  const [template, { act } = {}] = SCREENS[name];
  const label = phone ? `${name}-phone` : name;
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${label}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`${label}: ${m.text().slice(0, 300)}`));
  const settled = async () => {
    await page.waitForFunction(
      () => document.getElementById('root')?.childElementCount && !document.querySelector('[aria-busy="true"], [aria-label="Loading"]'),
      null,
      { timeout: 20_000 },
    );
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);
  };
  try {
    await page.goto(`${base}/#${template.replace(/\{(\w+)\}/g, (_, key) => ids[key])}`);
    // The banner that offers to reset the demo is the same on every screen, so it's left out. The
    // business is still labelled as a demo in the header.
    await page.addStyleTag({ content: '[aria-label="Demo business"] { display: none }' });
    await settled();
    if (act) {
      await act(page);
      await settled();
    }
    await save(label, await page.screenshot());
  } catch (e) {
    problems.push(`${label}: ${e.message.split('\n')[0]}`);
  } finally {
    await page.close();
  }
}

/** Takes these screens on both devices, a few at a time. */
async function takeAll(names, ids) {
  const contexts = {};
  for (const phone of [false, true])
    for (const dark of [false, true]) {
      const context = await contextFor(phone, dark);
      if (ids.business) await context.addInitScript((id) => window.localStorage.setItem('selected-business', id), ids.business);
      contexts[`${phone}${dark}`] = context;
    }
  const queue = names.flatMap((name) => [false, true].map((phone) => [name, phone]));
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const [name, phone] = job;
        await take(contexts[`${phone}${Boolean(SCREENS[name][1]?.dark)}`], name, ids, phone);
      }
    }),
  );
}

/** Rebuilds the demo business through the app's own button; returns the IDs the routes use. */
async function demo() {
  const page = await setup.newPage();
  await page.goto(`${base}/#/welcome`);
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  await page.waitForURL('**/#/dashboard', { timeout: 120_000 });
  await page.close();
  const business = (await call('GET', '/businesses')).find((b) => b.is_demo).id;
  const b = `/businesses/${business}`;
  const items = async (path) => {
    const body = await call('GET', `${b}${path}`);
    return body.items ?? body;
  };
  const invoices = await items('/invoices?per_page=100');
  const invoice = invoices.find((i) => i.paid > 0 && i.balance > 0) ?? invoices[0];
  const draft = invoices.find((i) => i.status === 'draft');
  // The demo has no schedule, so repeat its latest invoice each month.
  const { today } = await call('GET', b);
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1, 1);
  const source = invoices.find((i) => i.balance === 0 && i.paid > 0) ?? invoice;
  await call('POST', `${b}/recurring-invoices`, {
    invoice_id: source.id,
    name: 'Monthly contract',
    frequency: 'monthly',
    next_date: next.toISOString().slice(0, 10),
  }).catch((e) => problems.push(`recurring: ${e.message}`));
  const pots = await items('/allocations/destinations');
  // Confirm this year's payments with the demo's rules, so the balances have something in them, and leave the latest to review.
  const yearStart = (await call('GET', b)).current_financial_year.start;
  await call('POST', `${b}/allocations/backfill`, { from: yearStart, to: today });
  const pending = await items('/allocations?status=pending&per_page=100');
  for (const { id } of pending.slice(1).reverse()) {
    const { plan } = await call('GET', `${b}/allocations/${id}`);
    await call('POST', `${b}/allocations/${id}/confirm`, {
      lines: plan.lines.map((l) => ({ destination_id: l.destination_id, amount: l.amount, rule_id: l.rule_id })),
    });
  }
  await call('POST', `${b}/allocations/spending`, {
    destination_id: pots.find((d) => d.name === 'Emergency fund').id,
    amount: 32_000,
    spent_on: today,
    description: 'Laptop repair',
  });
  // Pay any provisional tax that has fallen due, as the demo's GST is.
  for (const p of (await call('GET', `${b}/income-tax`)).years[0].payments.filter((p) => p.status === 'overdue'))
    await call('POST', `${b}/cash-movements`, {
      kind: 'income_tax_payment',
      movement_date: p.due_date,
      amount: p.outstanding,
      description: `Provisional tax, ${p.label.toLowerCase()}`,
    });
  return {
    business,
    invoice: invoice.id,
    customer: invoice.customer_id,
    draft: draft.id,
    quote: (await items('/quotes'))[0].id,
    allocation: pending[0].id,
  };
}

try {
  mkdirSync(outDir, { recursive: true });
  const wanted = Object.keys(SCREENS).filter((n) => !only.length || only.includes(n));
  const existing = (await call('GET', '/businesses')).filter((b) => b.is_demo);
  if ((await call('GET', '/businesses')).some((b) => !b.is_demo))
    throw new Error('This server has a business of its own: use an empty data folder (see the top of this file).');
  for (const b of existing) await call('DELETE', `/businesses/${b.id}`, { confirmation_name: b.name });
  await takeAll(
    wanted.filter((n) => SCREENS[n][1]?.first),
    {},
  );
  // The throwaway owner needs a name for the activity log. It's made up too.
  const { preferences } = await call('GET', '/users/me');
  await call('PUT', '/users/me', { first_name: 'Sam', last_name: 'Fernbird', preferences });
  const ids = await demo();
  await takeAll(
    wanted.filter((n) => !SCREENS[n][1]?.first),
    ids,
  );
  const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  for (const name of Object.keys(SCREENS))
    if (!html.includes(`/img/tour/${name}.webp`)) problems.push(`${name}: no slide in site/index.html`);
  console.log(`${wanted.length} screens saved in site/img/tour.`);
} catch (e) {
  problems.push(e.message);
} finally {
  await browser.close();
}
if (problems.length) {
  console.log(`PROBLEMS:\n${[...new Set(problems)].join('\n')}`);
  process.exitCode = 1;
}
