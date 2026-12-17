import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Period } from '@/lib/periods';
import { renderWithProviders } from '@/test/render';
import { PeriodPicker } from './PeriodPicker';

const TODAY = '2026-12-18';
const FY_START = '2026-04-01';
const THIS_FY: Period = { key: 'this_fy', from: '2026-04-01', to: '2027-03-31' };

/** The picker as a page uses it: the period follows every change. */
function Harness({ initial, onChange }: { initial: Period; onChange: (period: Period) => void }) {
  const [period, setPeriod] = useState(initial);
  return (
    <PeriodPicker
      value={period}
      today={TODAY}
      fyStart={FY_START}
      onChange={(next) => {
        onChange(next);
        setPeriod(next);
      }}
    />
  );
}

function setup(initial: Period = THIS_FY) {
  const onChange = vi.fn<(period: Period) => void>();
  renderWithProviders(<Harness initial={initial} onChange={onChange} />);
  return onChange;
}

const rangeInput = () => screen.getByRole('button', { name: 'Custom date range' });
const day = (label: string) => screen.getByRole('button', { name: label });

async function choose(option: string) {
  await userEvent.click(screen.getByRole('combobox', { name: 'Period' }));
  await userEvent.click(await screen.findByRole('option', { name: option, hidden: true }));
}

describe('period picker', () => {
  it('sets a preset’s dates from the business’s today and financial year', async () => {
    const onChange = setup();
    await choose('Last month');
    expect(onChange).toHaveBeenLastCalledWith({ key: 'last_month', from: '2026-11-01', to: '2026-11-30' });
    await choose('Last financial year');
    expect(onChange).toHaveBeenLastCalledWith({ key: 'last_fy', from: '2025-04-01', to: '2026-03-31' });
    expect(screen.queryByRole('button', { name: 'Custom date range' })).not.toBeInTheDocument();
  });

  it('starts a custom range from the period already shown', async () => {
    const onChange = setup();
    await choose('Custom range');
    expect(onChange).toHaveBeenLastCalledWith({ key: 'custom', from: '2026-04-01', to: '2027-03-31' });
    expect(rangeInput()).toHaveTextContent('01/04/2026 – 31/03/2027');
  });

  it('changes the period once both dates are picked', async () => {
    const onChange = setup({ key: 'custom', from: '2026-04-01', to: '2027-03-31' });
    await userEvent.click(rangeInput());
    await userEvent.click(day('6 April 2026'));
    // Half a range: the picker shows it, the period stays as it was.
    expect(rangeInput()).toHaveTextContent('06/04/2026 –');
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(day('20 April 2026'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ key: 'custom', from: '2026-04-06', to: '2026-04-20' });
    expect(rangeInput()).toHaveTextContent('06/04/2026 – 20/04/2026');
  });

  it('puts a range picked end first in order, across months', async () => {
    const onChange = setup({ key: 'custom', from: '2026-04-01', to: '2026-04-30' });
    await userEvent.click(rangeInput());
    await userEvent.click(screen.getByRole('button', { name: 'Next month' }));
    await userEvent.click(day('12 May 2026'));
    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await userEvent.click(day('20 April 2026'));
    expect(onChange).toHaveBeenCalledWith({ key: 'custom', from: '2026-04-20', to: '2026-05-12' });
  });

  it('allows a single day', async () => {
    const onChange = setup({ key: 'custom', from: '2026-04-01', to: '2026-04-30' });
    await userEvent.click(rangeInput());
    await userEvent.click(day('15 April 2026'));
    await userEvent.click(day('15 April 2026'));
    expect(onChange).toHaveBeenCalledWith({ key: 'custom', from: '2026-04-15', to: '2026-04-15' });
  });

  it('goes back to the period’s dates when closed after picking only a start', async () => {
    const onChange = setup({ key: 'custom', from: '2026-04-06', to: '2026-04-20' });
    await userEvent.click(rangeInput());
    await userEvent.click(day('13 April 2026'));
    expect(rangeInput()).toHaveTextContent('13/04/2026 –');
    await userEvent.keyboard('{Escape}');
    expect(rangeInput()).toHaveTextContent('06/04/2026 – 20/04/2026');
    expect(onChange).not.toHaveBeenCalled();
    // And a new range can still be picked afterwards.
    await userEvent.click(rangeInput());
    await userEvent.click(day('8 April 2026'));
    await userEvent.click(day('9 April 2026'));
    expect(onChange).toHaveBeenCalledWith({ key: 'custom', from: '2026-04-08', to: '2026-04-09' });
  });

  it('keeps the end within five years of the start', async () => {
    setup({ key: 'custom', from: '2026-04-01', to: '2026-04-30' });
    await userEvent.click(rangeInput());
    const toYears = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Choose a month' }));
      await userEvent.click(screen.getByRole('button', { name: 'Choose a year' }));
    };
    // Nothing picked yet: every year can be chosen.
    await toYears();
    expect(screen.getByRole('button', { name: '2020' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: '2026' }));
    await userEvent.click(screen.getByRole('button', { name: 'Apr' }));
    // Picking 6 April 2026 as the start leaves 7 April 2021 to 5 April 2031 to choose from.
    await userEvent.click(day('6 April 2026'));
    await toYears();
    expect(screen.getByRole('button', { name: '2020' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '2021' })).toBeEnabled();
  });
});
