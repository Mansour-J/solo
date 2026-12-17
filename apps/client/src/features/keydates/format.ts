import type { KeyDateStatus, YearKeyDate } from './api';

/** Each status's badge. Passed dates are grey; dates ahead keep their colour. */
export const STATUS: Record<KeyDateStatus, { label: string; color: string }> = {
  overdue: { label: 'Overdue', color: 'red' },
  due_soon: { label: 'Due soon', color: 'orange' },
  upcoming: { label: 'Upcoming', color: 'brand' },
  paid: { label: 'Paid', color: 'teal' },
  refund_due: { label: 'Refund due', color: 'blue' },
  refunded: { label: 'Refunded', color: 'teal' },
  passed: { label: 'Passed', color: 'gray' },
};

/** "Today", "Tomorrow", "In 28 days", "Yesterday", "225 days ago", or "225 days overdue". */
export function whenLabel(days: number, status: KeyDateStatus): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `In ${days} days`;
  if (status === 'overdue') return days === -1 ? '1 day overdue' : `${-days} days overdue`;
  return days === -1 ? 'Yesterday' : `${-days} days ago`;
}

/** The amount worth showing for a date, and what it is ("still to pay", "refund due"), or null. */
export function amountLine(item: YearKeyDate): { value: number; words: string } | null {
  const amount = item.amount;
  if (amount == null) return null;
  switch (item.status) {
    case 'paid':
      return { value: amount, words: 'paid' };
    case 'refunded':
      return { value: -amount, words: 'refund received' };
    case 'refund_due':
      return { value: item.outstanding, words: 'refund due' };
    case 'overdue':
      return { value: item.outstanding, words: 'still to pay' };
    default:
      return amount < 0 ? { value: -amount, words: 'refund' } : { value: item.outstanding, words: 'to pay' };
  }
}
