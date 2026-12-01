import type { ReactNode } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import FechamentoPage from './page';

const api = vi.hoisted(() => ({ fetch: vi.fn(), list: vi.fn() }));
vi.mock('@/lib/api', async () => ({ ...await vi.importActual<typeof import('@/lib/api')>('@/lib/api'),
  apiFetch: api.fetch, apiFetchList: api.list }));
vi.mock('@/lib/use-auth-guard', () => ({
  useAuthGuard: () => ({ token: 'test-token', user: { role: 'admin' }, loading: false, error: '' }),
}));
vi.mock('@/components/page-shell', () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

const charge = { type: 'servico', item_id: 51, client_id: 7, payer_client_id: 7,
  client_name: 'Cliente ativo', client_type: 'pf', vehicle_plate: 'ABC1D23',
  title: 'Instalação', quantity: 1, unit_price: 80, installment_count: 1, generated_count: 0,
  remaining_installments: 1, per_installment_amount: 80, amount_to_generate: 80,
  total_remaining: 80, start_date: '2026-11-10', date_basis: 'service_date' };

beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue([]);
  api.fetch.mockImplementation(async (path: string) => {
    if (path.startsWith('/billing-closure/simulate?')) {
      return { reference_month: '11/2026', billing_month: '12/2026',
        total_contracts: 0, to_generate: 0, already_generated: 0, total_amount: 0,
        items: [], uninstall_events: [], total_uninstall_fees: 0, charge_items: [charge],
        total_services: 80, grand_total: 80, payer_boleto_formats: { 7: 'unico' },
        pendencias_cadastro: [{ tipo: 'contrato', contract_id: 13, event_id: null, client_id: 1,
          client_name: 'Cliente excluído', vehicle_plate: 'XYZ9Z99',
          motivo: 'Contrato #13 referencia cliente removido #1.' }] };
    }
    throw new Error(`Requisição inesperada: ${path}`);
  });
});

it('mostra o contrato de cadastro excluído como pendência e segue com a prévia dos demais', async () => {
  const user = userEvent.setup();
  const { container } = render(<FechamentoPage />);
  fireEvent.change(container.querySelector('input[type="month"]')!, { target: { value: '2026-11' } });
  await user.click(screen.getByRole('button', { name: 'Simular fechamento' }));

  const notice = within(await screen.findByRole('region', { name: 'Itens fora do fechamento' }));
  expect(notice.getByText('1 item ficou fora deste fechamento por cadastro excluído')).toBeInTheDocument();
  expect(notice.getByText(/Contrato #13 · Cliente excluído · XYZ9Z99 — Contrato #13 referencia cliente removido #1\./))
    .toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Editar Instalação' })).toBeInTheDocument();
  expect(screen.queryByText('Contrato #13 referencia cliente removido #1.', { selector: '[role="alert"]' }))
    .not.toBeInTheDocument();
});
