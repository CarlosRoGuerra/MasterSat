import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FechamentoPage from './page';

const api = vi.hoisted(() => ({ fetch: vi.fn(), list: vi.fn() }));
vi.mock('@/lib/api', async () => ({ ...await vi.importActual<typeof import('@/lib/api')>('@/lib/api'),
  apiFetch: api.fetch, apiFetchList: api.list }));
vi.mock('@/lib/use-auth-guard', () => ({
  useAuthGuard: () => ({ token: 'test-token', user: { role: 'admin' }, loading: false, error: '' }),
}));
vi.mock('@/components/page-shell', () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

function item(contract_id: number, client_name: string, already_generated: boolean) {
  return { type: 'recorrente', contract_id, client_id: contract_id, client_name, payer_client_id: contract_id,
    payer_name: client_name, client_type: 'pf', vehicle_plate: `PLC${contract_id}A00`, tracker_imei: null,
    plan_name: 'MENSALIDADE 64,99', plan_price: 64.99, billing_amount: 64.99, is_prorata: false,
    prorated_days: 0, days_in_month: 0, first_month_charges: [], total_first_billing: 64.99,
    period_label: '12/2026', due_date: '2026-12-20', already_generated, billing_day: 20 };
}

const downloads: string[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  downloads.length = 0;
  api.list.mockResolvedValue([]);
  api.fetch.mockImplementation(async (path: string) => {
    if (path.startsWith('/billing-closure/simulate?')) {
      return { reference_month: '11/2026', billing_month: '12/2026', total_contracts: 2, to_generate: 1,
        already_generated: 1, total_amount: 64.99,
        items: [item(283, 'CLIENTE DO CARNÊ', true), item(700, 'CLIENTE A GERAR', false)],
        uninstall_events: [], total_uninstall_fees: 0, charge_items: [], total_services: 0, grand_total: 64.99,
        payer_boleto_formats: { 283: 'unico', 700: 'unico' }, pendencias_cadastro: [] };
    }
    throw new Error(`Requisição inesperada: ${path}`);
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    downloads.push(String(url));
    return new Response(new Blob(['xlsx']), { status: 200 });
  }));
  URL.createObjectURL = vi.fn(() => 'blob:excel');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => { vi.unstubAllGlobals(); });

it('o Excel traz só o que vai ser gerado, a menos que "Mostrar já geradas" esteja marcado', async () => {
  const user = userEvent.setup();
  const { container } = render(<FechamentoPage />);
  fireEvent.change(container.querySelector('input[type="month"]')!, { target: { value: '2026-11' } });
  await user.click(screen.getByRole('button', { name: 'Simular fechamento' }));
  expect((await screen.findAllByText('CLIENTE A GERAR')).length).toBeGreaterThan(0);
  expect(screen.queryAllByText('CLIENTE DO CARNÊ')).toHaveLength(0);

  await user.click(screen.getByRole('button', { name: /Excel/ }));
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(new URL(downloads[0]).searchParams.has('incluir_ja_gerados')).toBe(false);

  await user.click(screen.getByRole('checkbox', { name: /Mostrar já geradas/ }));
  expect(screen.getAllByText('CLIENTE DO CARNÊ').length).toBeGreaterThan(0);
  await user.click(screen.getByRole('button', { name: /Excel/ }));
  await waitFor(() => expect(downloads).toHaveLength(2));
  expect(new URL(downloads[1]).searchParams.get('incluir_ja_gerados')).toBe('true');
});
