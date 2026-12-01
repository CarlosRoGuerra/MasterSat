import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RastreadoresPage from './page';

const api = vi.hoisted(() => ({ fetch: vi.fn(), all: vi.fn(), list: vi.fn() }));
const auth = vi.hoisted(() => ({ role: 'admin' }));
vi.mock('@/lib/api', async () => ({
  ...await vi.importActual<typeof import('@/lib/api')>('@/lib/api'),
  apiFetch: api.fetch, apiFetchAll: api.all, apiFetchList: api.list,
}));
vi.mock('@/lib/use-auth-guard', () => ({
  useAuthGuard: () => ({ token: 'local-token', user: { role: auth.role }, loading: false, error: '' }),
}));
vi.mock('@/components/page-shell', () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('@/lib/assistant-context', () => ({ useAssistantContextActions: vi.fn() }));
vi.mock('next/navigation', () => {
  const params = new URLSearchParams();
  const router = { replace: vi.fn() };
  return { useSearchParams: () => params, useRouter: () => router };
});

const clients = [
  { id: 1, name: 'Cliente anterior', cpf_cnpj: '11111111111' },
  { id: 2, name: 'Carlos Roberto', cpf_cnpj: '15964802702' },
];
const vehicles = [
  { id: 7, client_id: 1, plate: 'OXD0A94', model: 'Modelo atual' },
  { id: 8, client_id: 2, plate: 'ABC1D23', model: 'Outro veículo' },
];
const initialTracker = {
  id: 5, imei: 'DES000005', brand: 'suntec', model: 'ST 300', status: 'instalado',
  client_id: 1, vehicle_id: 7, client_name: 'Cliente anterior', vehicle_plate: 'OXD0A94',
  install_date: '2025-11-14', active_plan_id: 10, active_plan_name: 'Plano atual',
};
let tracker = { ...initialTracker };
let saveError = '';

beforeEach(() => {
  auth.role = 'admin';
  tracker = { ...initialTracker };
  saveError = '';
  vi.clearAllMocks();
  api.all.mockImplementation(async (path: string) => {
    if (path.startsWith('/trackers')) return [tracker];
    if (path === '/clients') return clients;
    if (path === '/vehicles') return vehicles;
    throw new Error(`Requisição inesperada: ${path}`);
  });
  api.list.mockResolvedValue([]);
  api.fetch.mockImplementation(async (path: string, options?: RequestInit) => {
    if (options?.method === 'POST' || options?.method === 'PUT') {
      if (saveError) throw new Error(saveError);
      const body = JSON.parse(String(options.body));
      tracker = { ...tracker, ...(body.tracker_update || body), client_id: body.client_id ?? tracker.client_id };
      return tracker;
    }
    if (path.startsWith('/plans')) return [{ id: 10, name: 'Plano atual', price: 64.99 }];
    if (path === '/integrations/multiportal/manufacturers') return [];
    if (path === '/integrations/multiportal/status') return { enabled: false };
    if (path.endsWith('/history')) return [];
    if (path.startsWith('/contracts?')) return [{ id: 20, tracker_id: 5, vehicle_id: 7, plan_id: 10, status: 'ativo' }];
    if (path.startsWith('/trackers/billing-day-suggestion')) return { dia: 10, origem: 'contrato_ativo', contrato_id: 20, alternativas: [] };
    throw new Error(`Requisição inesperada: ${path}`);
  });
});

function mutations() {
  return api.fetch.mock.calls.filter(([, options]) => ['POST', 'PUT', 'DELETE'].includes(options?.method));
}

async function openEditor(user: ReturnType<typeof userEvent.setup>) {
  render(<RastreadoresPage />);
  const buttons = await screen.findAllByRole('button', { name: 'Editar' });
  await user.click(buttons[0]);
  return within(screen.getByRole('dialog', { name: 'Editar rastreador' }));
}

async function selectByDocument(user: ReturnType<typeof userEvent.setup>, editor: Awaited<ReturnType<typeof openEditor>>) {
  await user.type(editor.getByPlaceholderText('CPF/CNPJ do cliente'), '15964802702');
  await user.click(editor.getByRole('button', { name: 'Buscar cliente' }));
}

describe('Troca de cliente pela edição do rastreador', () => {
  it('abre cobrança manual com cliente, veículo e contrato salvos sem perder a edição técnica', async () => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    await user.type(editor.getByPlaceholderText('Observações técnicas'), 'Dados ainda não salvos');
    const original = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation((path: string, options?: RequestInit) => path === '/client-charge-items/'
      ? Promise.resolve({ id: 101 }) : original(path, options));
    const open = editor.getByRole('button', { name: 'Adicionar cobrança manual' });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    const charge = within(screen.getByRole('dialog', { name: 'Adicionar cobrança manual' }));
    expect(screen.queryByRole('dialog', { name: 'Editar rastreador' })).not.toBeInTheDocument();
    expect(charge.getByText(/Cliente anterior · OXD0A94 · Rastreador DES000005/)).toBeInTheDocument();
    await user.type(charge.getByRole('textbox', { name: /^Descrição/ }), 'Instalação');
    await user.type(charge.getByRole('textbox', { name: /^Valor/ }), '120,50');
    fireEvent.change(charge.getByLabelText(/^Vencimento/), { target: { value: '2026-11-10' } });
    await user.click(charge.getByRole('button', { name: 'Adicionar ao fechamento' }));
    const restored = within(await screen.findByRole('dialog', { name: 'Editar rastreador' }));
    expect(restored.getByRole('status')).toHaveTextContent('Confira-a no fechamento do mês anterior ao vencimento');
    expect(restored.getByPlaceholderText('Observações técnicas')).toHaveValue('Dados ainda não salvos');
    expect(mutations()).toHaveLength(1);
    expect(mutations()[0][0]).toBe('/client-charge-items/');
    expect(JSON.parse(mutations()[0][1].body)).toMatchObject({ client_id: 1, vehicle_id: 7, tracker_id: 5, contract_id: 20, start_date: '2026-11-10', date_basis: 'due_date', unit_price: 120.50 });
  });

  it('exige salvar a troca de cliente antes de lançar uma cobrança', async () => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    await selectByDocument(user, editor);
    expect(editor.getByRole('button', { name: 'Adicionar cobrança manual' })).toBeDisabled();
    expect(editor.getByText(/Salve o vínculo com o cliente/)).toBeInTheDocument();
    expect(mutations()).toHaveLength(0);
  });

  it('não disponibiliza lançamento financeiro para o operacional', async () => {
    auth.role = 'operacional';
    const editor = await openEditor(userEvent.setup());
    expect(editor.queryByRole('button', { name: 'Adicionar cobrança manual' })).not.toBeInTheDocument();
  });

  it.each(['CPF/CNPJ', 'nome'])('mantém a placa ao buscar por %s e salva a troca junto com os dados técnicos', async (search) => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    if (search === 'CPF/CNPJ') {
      await selectByDocument(user, editor);
    } else {
      await user.click(editor.getByRole('button', { name: 'Remover seleção' }));
      expect(editor.getByRole('combobox', { name: 'Veículo vinculado' })).toHaveValue('7');
      await user.type(editor.getByPlaceholderText('Buscar cliente por nome…'), 'Carlos');
      await user.click(editor.getByRole('button', { name: /Carlos Roberto/ }));
    }
    expect(editor.getByRole('combobox', { name: 'Veículo vinculado' })).toHaveValue('7');
    expect(editor.getByRole('option', { name: /OXD0A94/ })).toBeInTheDocument();
    expect(editor.getByText(/Contrato ativo neste veículo/)).toBeInTheDocument();
    expect(editor.getByText(/O novo cliente será o pagador/)).toBeInTheDocument();
    await user.clear(editor.getByPlaceholderText('Modelo'));
    await user.type(editor.getByPlaceholderText('Modelo'), 'ST 300 atualizado');
    await user.click(editor.getByRole('button', { name: 'Atualizar rastreador' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Editar rastreador' })).not.toBeInTheDocument());
    const calls = mutations();
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('/trackers/5/change-client');
    const body = JSON.parse(calls[0][1].body);
    expect(body).toMatchObject({ client_id: 2, expected_vehicle_id: 7, expected_client_id: 1, tracker_update: { model: 'ST 300 atualizado', install_date: '2025-11-14', status: 'instalado' } });
    expect(body.tracker_update).not.toHaveProperty('imei');
    expect(body.tracker_update).not.toHaveProperty('client_id');
    expect(body.tracker_update).not.toHaveProperty('vehicle_id');
  });

  it('mantém a seleção e a placa se a API recusar uma tela desatualizada', async () => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    await selectByDocument(user, editor);
    saveError = 'O cliente do veículo mudou. Atualize a tela antes de trocar o cliente.';
    await user.click(editor.getByRole('button', { name: 'Atualizar rastreador' }));
    expect(await editor.findByText(saveError)).toBeInTheDocument();
    expect(editor.getByText('Carlos Roberto')).toBeInTheDocument();
    expect(editor.getByRole('combobox', { name: 'Veículo vinculado' })).toHaveValue('7');
    expect(mutations()).toHaveLength(1);
  });

  it('continua exigindo desinstalação quando o operador remove a placa', async () => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    await user.selectOptions(editor.getByRole('combobox', { name: 'Veículo vinculado' }), '');
    await user.click(editor.getByRole('button', { name: 'Atualizar rastreador' }));
    expect(await editor.findByText('Use a desinstalação do veículo para remover um vínculo existente.')).toBeInTheDocument();
    expect(mutations()).toHaveLength(0);
  });

  it('preserva o identificador importado também na edição técnica comum', async () => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    await user.type(editor.getByPlaceholderText('Observações técnicas'), 'Observação');
    await user.click(editor.getByRole('button', { name: 'Atualizar rastreador' }));
    await waitFor(() => expect(mutations()).toHaveLength(1));
    const [path, options] = mutations()[0];
    expect(path).toBe('/trackers/5');
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body)).not.toHaveProperty('imei');
    expect(tracker.imei).toBe('DES000005');
  });
});

describe('Dia do vencimento de um contrato existente', () => {
  const contrato = { id: 20, tracker_id: 5, vehicle_id: 7, plan_id: 10, status: 'ativo', billing_day: 10 };

  beforeEach(() => {
    api.all.mockImplementation(async (path: string) => {
      if (path.startsWith('/trackers')) return [tracker];
      if (path === '/clients') return clients.map(c => ({ ...c, billing_day: 15 }));
      if (path === '/vehicles') return vehicles;
      throw new Error(`Requisição inesperada: ${path}`);
    });
    const original = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path.startsWith('/contracts?')) return Promise.resolve([contrato]);
      if (path === '/contracts/20' && options?.method === 'PUT') {
        return Promise.resolve({ ...contrato, ...JSON.parse(String(options.body)) });
      }
      return original(path, options);
    });
  });

  it('corrige o dia de uma placa migrada com dia diferente do cadastro', async () => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    const dia = editor.getByRole('textbox', { name: 'Dia do vencimento' });
    await waitFor(() => expect(dia).toHaveValue('10'));
    expect(editor.getByText(/O cadastro do cliente vence todo dia 15, mas este contrato vence no dia 10/)).toBeInTheDocument();
    const salvar = editor.getByRole('button', { name: 'Salvar dia' });
    expect(salvar).toBeDisabled();

    await user.clear(dia);
    await user.type(dia, '15');
    await user.click(salvar);

    expect(await editor.findByText(/Vencimento alterado para todo dia 15/)).toBeInTheDocument();
    expect(mutations()).toHaveLength(1);
    expect(mutations()[0][0]).toBe('/contracts/20');
    expect(JSON.parse(mutations()[0][1].body)).toEqual({ billing_day: 15 });
    expect(editor.queryByText(/O cadastro do cliente vence todo dia/)).not.toBeInTheDocument();
    expect(salvar).toBeDisabled();
  });

  it('não envia dia inválido', async () => {
    const user = userEvent.setup();
    const editor = await openEditor(user);
    const dia = editor.getByRole('textbox', { name: 'Dia do vencimento' });
    await waitFor(() => expect(dia).toHaveValue('10'));
    await user.clear(dia);
    await user.type(dia, '32');
    expect(editor.getByRole('button', { name: 'Salvar dia' })).toBeDisabled();
    expect(mutations()).toHaveLength(0);
  });

  it('só o administrador altera o dia', async () => {
    auth.role = 'operacional';
    const editor = await openEditor(userEvent.setup());
    expect(editor.queryByRole('button', { name: 'Salvar dia' })).not.toBeInTheDocument();
  });
});
