import { Button, Group, Modal, SimpleGrid, Stack, Text, Textarea } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useState } from 'react';
import { z } from 'zod';
import { confirmAction } from '@/components/confirmAction';
import { MoneyInput, MoneyText } from '@/components/Money';
import { useCurrentBusiness } from '@/features/businesses/api';
import { financialKeys } from '@/features/invoices/api';
import { formatDate } from '@/lib/format';
import { zodValidate } from '@/lib/forms';
import { api, unwrap } from '@/services/api/client';
import { useApiMutation } from '@/services/api/query';
import { incomeTaxKeys, type TaxYear } from './api';

interface IrdValues {
  provisional_tax: number | null;
  residual_income_tax: number | null;
  other_charges: number | null;
  notes: string;
}

const schema = z
  .object({
    provisional_tax: z.number().min(0, 'Enter an amount of zero or more.').nullable(),
    notes: z.string().max(1000, 'Use 1,000 characters or fewer.'),
  })
  .passthrough();

function IrdForm({ year, onDone }: { year: TaxYear; onDone: () => void }) {
  const business = useCurrentBusiness();
  const ird = year.ird;
  const form = useForm<IrdValues>({
    initialValues: {
      provisional_tax: ird?.provisional_tax ?? null,
      residual_income_tax: ird?.residual_income_tax ?? null,
      other_charges: ird ? ird.other_charges : null,
      notes: ird?.notes ?? '',
    },
    validate: zodValidate<IrdValues>(schema),
  });
  const invalidate = [incomeTaxKeys.summary(business.id), ...financialKeys(business.id)];
  const save = useApiMutation(
    (v: IrdValues) =>
      unwrap(
        api.PUT('/api/v1/businesses/{business_id}/income-tax/ird-figures', {
          params: { path: { business_id: business.id } },
          body: { year_end: year.end, ...v, other_charges: v.other_charges ?? 0, notes: v.notes.trim() },
        }),
      ),
    { form, invalidate, successMessage: `IRD’s figures for ${year.label} saved`, onSuccess: onDone },
  );
  const remove = useApiMutation(
    () =>
      unwrap(
        api.DELETE('/api/v1/businesses/{business_id}/income-tax/ird-figures', {
          params: { path: { business_id: business.id }, query: { year_end: year.end } },
        }),
      ),
    { invalidate, successMessage: `IRD’s figures for ${year.label} removed`, onSuccess: onDone },
  );
  const confirmRemove = async () => {
    const ok = await confirmAction({
      title: `Remove IRD’s figures for ${year.label}?`,
      message: 'Solo’s own estimates will be used for this year’s instalments and terminal tax again.',
      confirmLabel: 'Remove',
      danger: true,
    });
    if (ok) remove.mutate();
  };
  return (
    <form onSubmit={form.onSubmit((v) => save.mutate(v))} noValidate>
      <Stack>
        <Text size="sm" c="dimmed">
          Copy these from myIR, under Income tax › {year.label.replace('FY', '')}. Leave out anything IRD hasn’t worked out yet.
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <MoneyInput
            label="Provisional tax"
            description="The provisional tax amount IRD set for the year."
            currency={business.currency}
            value={form.values.provisional_tax}
            onChange={(v) => form.setFieldValue('provisional_tax', v)}
            error={form.errors.provisional_tax}
          />
          <MoneyInput
            label="Residual income tax"
            description="From IRD’s assessment. Negative for a credit."
            currency={business.currency}
            allowNegative
            value={form.values.residual_income_tax}
            onChange={(v) => form.setFieldValue('residual_income_tax', v)}
            error={form.errors.residual_income_tax}
          />
        </SimpleGrid>
        <MoneyInput
          label="Penalties, interest and transfers"
          description="Penalties and interest charged, plus credits moved out to another year or tax, less credits moved in. Negative if more came in."
          currency={business.currency}
          allowNegative
          value={form.values.other_charges}
          onChange={(v) => form.setFieldValue('other_charges', v)}
          error={form.errors.other_charges}
        />
        <Textarea label="Notes" autosize minRows={2} maxLength={1000} {...form.getInputProps('notes')} />
        <Group justify="space-between">
          {ird ? (
            <Button variant="subtle" color="red" onClick={() => void confirmRemove()} loading={remove.isPending}>
              Remove
            </Button>
          ) : (
            <span />
          )}
          <Group gap="sm">
            <Button variant="default" onClick={onDone}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );
}

/** What the year's provisional tax and terminal tax are based on, and the button to enter IRD's own figures. */
export function IrdFigures({ year }: { year: TaxYear }) {
  const business = useCurrentBusiness();
  const [editing, setEditing] = useState(false);
  const ird = year.ird;
  const currency = business.currency;
  const provisional = year.provisional_tax;
  const fromIrd = ird?.provisional_tax !== null && ird?.provisional_tax !== undefined;
  return (
    <Stack gap={6}>
      {provisional !== null && provisional !== undefined ? (
        <Text size="sm">
          Provisional tax for {year.label}: <MoneyText value={provisional} currency={currency} size="sm" fw={600} />
          {fromIrd ? ', as IRD set it.' : ', last year’s residual income tax plus 5% (IRD’s standard option), because it was over $5,000.'}
        </Text>
      ) : (
        <Text size="sm" c="dimmed">
          No provisional tax for {year.label}: the year before’s residual income tax was $5,000 or less, or isn’t recorded here.
        </Text>
      )}
      {ird && ird.residual_income_tax !== null && ird.residual_income_tax !== undefined && (
        <Text size="sm">
          IRD assessed your residual income tax at <MoneyText value={ird.residual_income_tax} currency={currency} size="sm" fw={600} />
          {ird.other_charges !== 0 && (
            <>
              , with <MoneyText value={ird.other_charges} currency={currency} size="sm" fw={600} /> of penalties, interest and transfers
            </>
          )}
          : the payments below use IRD’s figures.
        </Text>
      )}
      <Group justify="space-between" gap="sm">
        <Text size="xs" c="dimmed">
          {ird
            ? `IRD’s figures entered ${formatDate(ird.updated_at.slice(0, 10))}${ird.notes ? `: ${ird.notes}` : '.'}`
            : 'Solo’s estimate. Once IRD sets your provisional tax or assesses your return, enter IRD’s figures so the payments match myIR.'}
        </Text>
        <Button size="compact-sm" variant="light" onClick={() => setEditing(true)}>
          {ird ? 'Edit IRD’s figures' : 'Enter IRD’s figures'}
        </Button>
      </Group>
      <Modal opened={editing} onClose={() => setEditing(false)} title={`IRD’s figures for ${year.label}`} size="lg">
        {editing && <IrdForm year={year} onDone={() => setEditing(false)} />}
      </Modal>
    </Stack>
  );
}
