import { Group, Select } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import dayjs from 'dayjs';
import { CalendarRange } from 'lucide-react';
import { useState } from 'react';
import { dateInputFormat } from '@/lib/format';
import { PERIOD_LABELS, periodRange, type Period, type PeriodKey } from '@/lib/periods';

type Range = [string | null, string | null];

/** The longest custom range, in years: the dashboard refuses a longer period. */
const MAX_RANGE_YEARS = 5;

/** Names for the calendar's arrows and headings, which Mantine leaves unnamed. */
const CALENDAR_LABELS = {
  previousMonth: 'Previous month',
  nextMonth: 'Next month',
  previousYear: 'Previous year',
  nextYear: 'Next year',
  previousDecade: 'Previous years',
  nextDecade: 'Next years',
  monthLevelControl: 'Choose a month',
  yearLevelControl: 'Choose a year',
};

/**
 * The custom range input. Picking a range takes two clicks, so it keeps the half-picked range to
 * itself (the period only changes once both dates are chosen) and goes back to the period's dates
 * if it is closed after only one click. Keyed by the period's dates, so it starts again when they change.
 * While the end is being picked, dates more than five years from the start can't be chosen.
 */
function CustomRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const [draft, setDraft] = useState<Range>([from, to]);
  const picking = draft[0] && !draft[1] ? dayjs(draft[0]) : null;
  return (
    <DatePickerInput
      type="range"
      aria-label="Custom date range"
      valueFormat={dateInputFormat()}
      w={250}
      allowSingleDateInRange
      ariaLabels={CALENDAR_LABELS}
      minDate={picking ? picking.subtract(MAX_RANGE_YEARS, 'year').add(1, 'day').format('YYYY-MM-DD') : undefined}
      maxDate={picking ? picking.add(MAX_RANGE_YEARS, 'year').subtract(1, 'day').format('YYYY-MM-DD') : undefined}
      value={draft}
      onChange={(range) => {
        setDraft(range);
        const [start, end] = range;
        if (start && end) onChange(start, end);
      }}
      onDropdownClose={() => setDraft((current) => (current[0] && current[1] ? current : [from, to]))}
    />
  );
}

/** Preset periods (this month, financial years…) plus a custom range. */
export function PeriodPicker({
  value,
  onChange,
  today,
  fyStart,
}: {
  value: Period;
  onChange: (period: Period) => void;
  today: string;
  fyStart: string;
}) {
  return (
    <Group gap="xs" wrap="wrap">
      <Select
        aria-label="Period"
        leftSection={<CalendarRange size={15} />}
        w={210}
        value={value.key}
        data={(Object.keys(PERIOD_LABELS) as PeriodKey[]).map((key) => ({ value: key, label: PERIOD_LABELS[key] }))}
        onChange={(key) => {
          if (!key) return;
          if (key === 'custom') onChange({ ...value, key: 'custom' });
          else onChange(periodRange(key as Exclude<PeriodKey, 'custom'>, today, fyStart));
        }}
      />
      {value.key === 'custom' && (
        <CustomRange
          key={`${value.from}|${value.to}`}
          from={value.from}
          to={value.to}
          onChange={(from, to) => onChange({ key: 'custom', from, to })}
        />
      )}
    </Group>
  );
}
