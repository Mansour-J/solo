import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@/services/api/errors';
import { renderWithProviders } from '@/test/render';
import { ErrorState } from './States';

describe('error state', () => {
  it('says why a request was refused, without offering to try again', () => {
    const refused = new ApiError('VALIDATION', 'Some fields need attention.', 422, { from: 'Choose a period of up to five years.' });
    renderWithProviders(<ErrorState error={refused} onRetry={vi.fn()} />);
    expect(screen.getByText('Choose a period of up to five years.')).toBeInTheDocument();
    expect(screen.queryByText('Some fields need attention.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('offers to try again when something went wrong', async () => {
    const onRetry = vi.fn();
    renderWithProviders(<ErrorState error={new ApiError('INTERNAL', 'Something went wrong on our side.', 500)} onRetry={onRetry} />);
    expect(screen.getByText('Something went wrong on our side.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
