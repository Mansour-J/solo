import type { Business } from '@solo/api-client';
import type * as BusinessesApi from '@/features/businesses/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import type { KeyDatesYear, YearKeyDate } from './api';
import { amountLine, whenLabel } from './format';
import { KeyDatesPage } from './KeyDatesPage';

const { business } = vi.hoisted(() => ({
  business: { id: 'b1', currency: 'NZD', today: '2027-01-05' } as unknown as Business,
}));
vi.mock('@/features/businesses/api', async (importOriginal) => ({
  ...(await importOriginal<typeof BusinessesApi>()),
  useCurrentBusiness: () => business,
}));

afterEach(() => vi.restoreAllMocks());

function date(
  fields: Partial<YearKeyDate> & Pick<YearKeyDate, 'kind' | 'title' | 'detail' | 'date' | 'days_left' | 'status'>,
): YearKeyDate {
  return { amount: null, outstanding: 0, estimate: false, link: '/gst', ...fields };
}

const fy2027: KeyDatesYear = {
  today: '2027-01-05',
  label: 'FY2027',
  start: '2026-04-01',
  end: '2027-03-31',
  earliest: '2025-04-01',
  latest: '2028-03-31',
  items: [
    date({
      kind: 'gst_return',
      title: 'GST return',
      detail: '1 Feb – 31 Mar 2026',
      date: '2026-05-07',
      days_left: -243,
      status: 'overdue',
      amount: 15_000,
      outstanding: 15_000,
    }),
    date({
      kind: 'income_tax_return',
      title: 'Income tax return (IR3)',
      detail: 'For FY2026, without a tax agent',
      date: '2026-07-07',
      days_left: -182,
      status: 'passed',
      link: '/income-tax',
    }),
    date({
      kind: 'provisional_tax',
      title: 'Provisional tax',
      detail: 'Instalment 1 of 3, FY2027',
      date: '2026-08-28',
      days_left: -130,
      status: 'paid',
      amount: 357_700,
      link: '/income-tax',
    }),
    date({
      kind: 'gst_return',
      title: 'GST return',
      detail: '1 Oct – 30 Nov 2026',
      date: '2027-01-15',
      days_left: 10,
      status: 'due_soon',
      amount: 4_500,
      outstanding: 4_500,
    }),
    date({
      kind: 'terminal_tax',
      title: 'Terminal tax',
      detail: 'Refund, FY2026',
      date: '2027-02-08',
      days_left: 34,
      status: 'upcoming',
      amount: -51_050,
      outstanding: 51_050,
      link: '/income-tax',
    }),
    date({
      kind: 'gst_return',
      title: 'GST return',
      detail: '1 Dec 2026 – 31 Jan 2027',
      date: '2027-03-01',
      days_left: 55,
      status: 'upcoming',
      amount: 2_000,
      outstanding: 2_000,
      estimate: true,
    }),
    date({
      kind: 'year_end',
      title: 'Financial year ends',
      detail: 'Then make your yearly report',
      date: '2027-03-31',
      days_left: 85,
      status: 'upcoming',
      link: '/year-end',
    }),
  ],
};

const fy2026: KeyDatesYear = {
  ...fy2027,
  label: 'FY2026',
  start: '2025-04-01',
  end: '2026-03-31',
  items: [
    date({
      kind: 'year_end',
      title: 'Financial year ends',
      detail: 'Then make your yearly report',
      date: '2026-03-31',
      days_left: -280,
      status: 'passed',
      link: '/year-end',
    }),
  ],
};

/** Answers with FY2026 for a day in it, else FY2027, and records the `date` asked for. */
function mockApi() {
  const asked: (string | null)[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL((input as Request).url);
    const day = url.searchParams.get('date');
    asked.push(day);
    return Response.json(day && day <= '2026-03-31' ? fy2026 : fy2027);
  });
  return asked;
}

/** The timeline entry holding this text. */
function entry(text: string): HTMLElement {
  const element = screen.getByText(text, { exact: false }).closest<HTMLElement>('.mantine-Timeline-item');
  if (!element) throw new Error(`no timeline entry for ${text}`);
  return element;
}

describe('labels', () => {
  it('counts days ahead, ago or overdue', () => {
    expect(whenLabel(0, 'due_soon')).toBe('Today');
    expect(whenLabel(1, 'due_soon')).toBe('Tomorrow');
    expect(whenLabel(28, 'upcoming')).toBe('In 28 days');
    expect(whenLabel(-1, 'passed')).toBe('Yesterday');
    expect(whenLabel(-30, 'paid')).toBe('30 days ago');
    expect(whenLabel(-1, 'overdue')).toBe('1 day overdue');
    expect(whenLabel(-243, 'overdue')).toBe('243 days overdue');
  });

  it('says what an amount is', () => {
    const [overdue, ir3, paid, dueSoon, refund] = fy2027.items;
    expect(amountLine(overdue!)).toEqual({ value: 15_000, words: 'still to pay' });
    expect(amountLine(ir3!)).toBeNull();
    expect(amountLine(paid!)).toEqual({ value: 357_700, words: 'paid' });
    expect(amountLine(dueSoon!)).toEqual({ value: 4_500, words: 'to pay' });
    expect(amountLine(refund!)).toEqual({ value: 51_050, words: 'refund' });
    expect(amountLine({ ...refund!, status: 'refund_due', outstanding: 20_000 })).toEqual({ value: 20_000, words: 'refund due' });
    expect(amountLine({ ...refund!, status: 'refunded' })).toEqual({ value: 51_050, words: 'refund received' });
  });
});

describe('key dates page', () => {
  it('shows the year’s dates in order, passed ones before today and the ones ahead after it', async () => {
    mockApi();
    renderWithProviders(<KeyDatesPage />, { path: '/key-dates' });
    expect(await screen.findByRole('heading', { name: 'FY2027' })).toBeInTheDocument();

    // The overdue return keeps its warning, with what's still to pay.
    const overdue = entry('1 Feb – 31 Mar 2026');
    expect(within(overdue).getByText('Overdue')).toBeInTheDocument();
    expect(within(overdue).getByText('243 days overdue')).toBeInTheDocument();
    expect(overdue).toHaveTextContent('$150.00 still to pay');
    expect(within(overdue).getByRole('link', { name: 'GST return' })).toHaveAttribute('href', '/gst');
    expect(within(entry('For FY2026, without a tax agent')).getByText('Passed')).toBeInTheDocument();
    expect(entry('Instalment 1 of 3, FY2027')).toHaveTextContent('$3,577.00 paid');

    // Ahead: how long is left, amounts to pay or receive, and estimates marked.
    const dueSoon = entry('1 Oct – 30 Nov 2026');
    expect(within(dueSoon).getByText('Due soon')).toBeInTheDocument();
    expect(within(dueSoon).getByText('In 10 days')).toBeInTheDocument();
    expect(entry('Refund, FY2026')).toHaveTextContent('$510.50 refund');
    expect(within(entry('1 Dec 2026 – 31 Jan 2027')).getByText('Estimate')).toBeInTheDocument();
    expect(screen.getAllByText('Estimate')).toHaveLength(1);

    // Passed dates come before today and look different from the ones ahead.
    const today = entry('Today');
    const order = (a: HTMLElement, b: HTMLElement) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(order(entry('Instalment 1 of 3, FY2027'), today)).toBeTruthy();
    expect(order(today, dueSoon)).toBeTruthy();
    for (const text of ['1 Feb – 31 Mar 2026', 'For FY2026, without a tax agent', 'Instalment 1 of 3, FY2027']) {
      expect(entry(text).querySelector('[data-passed]')).not.toBeNull();
    }
    for (const text of ['1 Oct – 30 Nov 2026', 'Then make your yearly report']) {
      expect(entry(text).querySelector('[data-passed]')).toBeNull();
    }

    expect(screen.getByText('Still to pay')).toBeInTheDocument();
    expect(screen.getByText('Next: GST return, in 10 days')).toBeInTheDocument();
  });

  it('moves between years, from the books’ first to next year', async () => {
    const asked = mockApi();
    renderWithProviders(<KeyDatesPage />, { path: '/key-dates' });
    expect(await screen.findByRole('heading', { name: 'FY2027' })).toBeInTheDocument();
    expect(asked).toEqual([null]);
    expect(screen.queryByRole('button', { name: 'This year' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Previous year' }));
    expect(await screen.findByRole('heading', { name: 'FY2026' })).toBeInTheDocument();
    expect(asked).toContain('2026-03-31');
    // The books start in FY2026, so there's nothing before it; today isn't in this year.
    expect(screen.getByRole('button', { name: 'Previous year' })).toBeDisabled();
    expect(screen.queryByText('Today')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'This year' }));
    expect(await screen.findByRole('heading', { name: 'FY2027' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next year' }));
    await waitFor(() => expect(asked).toContain('2027-04-01'));
  });

  it('stops at next year', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ...fy2027, latest: '2027-03-31' }));
    renderWithProviders(<KeyDatesPage />, { path: '/key-dates' });
    expect(await screen.findByRole('heading', { name: 'FY2027' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next year' })).toBeDisabled();
  });
});
