import { ActionIcon, Anchor, Badge, Button, Group, Paper, SimpleGrid, Skeleton, Stack, Text, Timeline } from '@mantine/core';
import dayjs from 'dayjs';
import { AlertTriangle, CalendarClock, Check, ChevronLeft, ChevronRight, Clock, HandCoins, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { MoneyText } from '@/components/Money';
import { Page } from '@/components/Page';
import { ErrorState, SectionCard } from '@/components/States';
import { useCurrentBusiness } from '@/features/businesses/api';
import { formatDate } from '@/lib/format';
import { useKeyDatesYear, type KeyDatesYear, type YearKeyDate } from './api';
import { amountLine, STATUS, whenLabel } from './format';

const ICONS: Partial<Record<YearKeyDate['status'], LucideIcon>> = {
  overdue: AlertTriangle,
  due_soon: Clock,
  upcoming: CalendarClock,
  paid: Check,
  refund_due: HandCoins,
  refunded: Check,
};

/** Passed dates' bullets and line: the border colour, quiet in light and dark. */
const MUTED = 'var(--mantine-color-default-border)';

/** One date: passed ones are grey and quiet (unless something is still owed); dates ahead stand out. */
function DateEntry({ item, currency }: { item: YearKeyDate; currency: string }) {
  const passed = item.days_left < 0;
  const owed = item.status === 'overdue' || item.status === 'refund_due';
  const quiet = passed && !owed;
  const status = STATUS[item.status];
  const amount = amountLine(item);
  const whenColor = item.status === 'overdue' ? 'red' : item.status === 'due_soon' ? 'orange' : undefined;
  return (
    <Stack gap={2} data-passed={passed || undefined}>
      <Group gap="xs" wrap="wrap">
        <Anchor
          component={Link}
          to={item.link}
          fw={passed ? 500 : 650}
          c={quiet ? 'dimmed' : 'var(--mantine-color-text)'}
          underline="hover"
        >
          {item.title}
        </Anchor>
        <Badge size="sm" variant={quiet ? 'outline' : 'light'} color={quiet ? MUTED : status.color} c={quiet ? 'dimmed' : undefined}>
          {status.label}
        </Badge>
        {item.estimate && (
          <Badge size="sm" variant="outline" color="gray">
            Estimate
          </Badge>
        )}
      </Group>
      <Text size="sm" c={quiet ? 'dimmed' : undefined} fw={passed ? 400 : 500}>
        {dayjs(item.date).format('ddd')} {formatDate(item.date)}
        {' · '}
        <Text span inherit c={whenColor}>
          {whenLabel(item.days_left, item.status)}
        </Text>
      </Text>
      <Text size="sm" c="dimmed">
        {item.detail}
        {amount && (
          <>
            {' · '}
            <MoneyText value={amount.value} currency={currency} inherit /> {amount.words}
          </>
        )}
      </Text>
    </Stack>
  );
}

function Stat({ label, value, note, color }: { label: string; value: number; note: string; color?: string }) {
  return (
    <Paper withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed" fw={500}>
        {label}
      </Text>
      <Text fz={22} fw={650} lh={1.3} className="tabular" c={color}>
        {value}
      </Text>
      <Text size="xs" c="dimmed" lineClamp={2}>
        {note}
      </Text>
    </Paper>
  );
}

function Summary({ year }: { year: KeyDatesYear }) {
  const passed = year.items.filter((i) => i.days_left < 0);
  const ahead = year.items.filter((i) => i.days_left >= 0);
  const overdue = year.items.filter((i) => i.status === 'overdue').length;
  const next = ahead[0];
  return (
    <SimpleGrid cols={3} spacing="sm">
      <Stat label="Passed" value={passed.length} note={passed.length ? 'Behind you' : 'None yet'} />
      <Stat label="Overdue" value={overdue} note={overdue ? 'Still to pay' : 'Nothing overdue'} color={overdue ? 'red' : undefined} />
      <Stat
        label="Ahead"
        value={ahead.length}
        note={next ? `Next: ${next.title}, ${whenLabel(next.days_left, next.status).toLowerCase()}` : `Nothing left in ${year.label}`}
      />
    </SimpleGrid>
  );
}

function YearTimeline({ year, currency }: { year: KeyDatesYear; currency: string }) {
  const passedCount = year.items.filter((i) => i.days_left < 0).length;
  const showToday = year.today >= year.start && year.today <= year.end;
  const entries: ({ today: true } | { today: false; item: YearKeyDate })[] = year.items.map((item) => ({ today: false, item }));
  if (showToday) entries.splice(passedCount, 0, { today: true });
  // Passed dates (up to today) have small grey bullets on a solid line; dates ahead have bullets
  // tinted in their status's colour, on a dashed line. Something still owed stays red or blue.
  return (
    <Timeline active={passedCount - (showToday ? 0 : 1)} color={MUTED} bulletSize={24} lineWidth={2}>
      {entries.map((entry, index) => {
        if (entry.today) {
          return (
            <Timeline.Item
              key="today"
              color="brand"
              lineVariant="dashed"
              bullet={<CalendarClock size={12} />}
              title={
                <Text fw={700} c="brand">
                  Today
                </Text>
              }
            >
              <Text size="sm" c="dimmed">
                {formatDate(year.today)}
              </Text>
            </Timeline.Item>
          );
        }
        const { item } = entry;
        const passed = item.days_left < 0;
        const owed = item.status === 'overdue' || item.status === 'refund_due';
        const Icon = ICONS[item.status];
        const color = STATUS[item.status].color;
        // Passed: a grey dot; still owed: filled in its colour; ahead: tinted in its colour.
        const bullet =
          passed && !owed
            ? { backgroundColor: MUTED, borderColor: MUTED, color: 'var(--mantine-color-dimmed)' }
            : passed
              ? {
                  backgroundColor: `var(--mantine-color-${color}-filled)`,
                  borderColor: `var(--mantine-color-${color}-filled)`,
                  color: 'var(--mantine-color-white)',
                }
              : {
                  backgroundColor: `var(--mantine-color-${color}-light)`,
                  borderColor: `var(--mantine-color-${color}-filled)`,
                  color: `var(--mantine-color-${color}-filled)`,
                };
        return (
          <Timeline.Item
            key={`${item.kind}-${item.date}-${item.detail}-${index}`}
            color={passed ? MUTED : color}
            lineVariant={passed ? 'solid' : 'dashed'}
            styles={{ itemBullet: bullet }}
            bullet={Icon ? <Icon size={12} /> : null}
          >
            <DateEntry item={item} currency={currency} />
          </Timeline.Item>
        );
      })}
    </Timeline>
  );
}

/** Planning › Key dates: every IRD date in a financial year, passed and ahead. */
export function KeyDatesPage() {
  const business = useCurrentBusiness();
  // Any day in the year shown; null is today's year.
  const [date, setDate] = useState<string | null>(null);
  const year = useKeyDatesYear(business.id, date);
  const data = year.data;
  const isCurrent = data ? data.today >= data.start && data.today <= data.end : true;
  const step = (days: number, from: string) => setDate(dayjs(from).add(days, 'day').format('YYYY-MM-DD'));

  return (
    <Page
      title="Key dates"
      description="Every IRD date in your financial year: GST returns, provisional and terminal tax, your income tax return and the year end. Passed dates are grey; the ones ahead are in colour."
      actions={
        data && (
          <Group gap={6} wrap="nowrap">
            <ActionIcon
              variant="default"
              size="lg"
              aria-label="Previous year"
              disabled={data.start <= data.earliest}
              onClick={() => step(-1, data.start)}
            >
              <ChevronLeft size={18} />
            </ActionIcon>
            <Text fw={650} miw={72} ta="center" aria-live="polite">
              {data.label}
            </Text>
            <ActionIcon
              variant="default"
              size="lg"
              aria-label="Next year"
              disabled={data.end >= data.latest}
              onClick={() => step(1, data.end)}
            >
              <ChevronRight size={18} />
            </ActionIcon>
            {!isCurrent && (
              <Button variant="subtle" onClick={() => setDate(null)}>
                This year
              </Button>
            )}
          </Group>
        )
      }
    >
      {year.isError ? (
        <ErrorState error={year.error} onRetry={() => void year.refetch()} />
      ) : !data ? (
        <Stack gap="sm">
          <Skeleton height={86} radius="md" />
          <Skeleton height={420} radius="lg" />
        </Stack>
      ) : (
        <>
          <Summary year={data} />
          <SectionCard title={data.label} description={`${formatDate(data.start)} – ${formatDate(data.end)}`}>
            <YearTimeline year={data} currency={business.currency} />
          </SectionCard>
        </>
      )}
    </Page>
  );
}
