import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { VehicleOnboardingWizard } from './vehicle-onboarding-wizard';

const api = vi.hoisted(() => ({ fetch: vi.fn(), list: vi.fn() }));
vi.mock('@/lib/api', async () => ({ ...await vi.importActual<typeof import('@/lib/api')>('@/lib/api'),
  apiFetch: api.fetch, apiFetchList: api.list }));

beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue([{ id: 9, imei: '866557080235742', status: 'em_estoque' }]);
  api.fetch.mockImplementation(async (path: string) => {
    if (path === '/plans' || path === '/service-products') return [];
    if (path === '/vehicles') return { id: 7, plate: 'SYX6E75' };
    if (path === '/trackers/9/link-vehicle') return {};
    throw new Error(`Requisição inesperada: ${path}`);
  });
});

const props = () => ({ open: true, token: 'test-token', initialClientId: 1,
  clients: [{ id: 1, name: 'Cliente de teste', cpf_cnpj: '00000000000' }],
  onComplete: vi.fn(), onClose: vi.fn() });

async function openEquipmentStep() {
  const user = userEvent.setup();
  await user.type(screen.getByPlaceholderText('ABC1D23'), 'SYX6E75');
  await user.click(screen.getByRole('button', { name: 'Cadastrar e avançar →' }));
  await screen.findByText('Vincular equipamento de rastreamento');
  return user;
}

describe('Local de instalação no cadastro de veículo', () => {
  it.each(['  Atrás do painel, lado do motorista  ', ''])('envia o local junto com o vínculo: %s', async location => {
    render(<VehicleOnboardingWizard {...props()} />);
    const user = await openEquipmentStep();
    const input = screen.getByRole('textbox', { name: 'Local de instalação' });
    expect(input).toHaveAttribute('maxlength', '120');
    fireEvent.change(input, { target: { value: location } });
    await user.click(screen.getByPlaceholderText('Buscar por IMEI, marca ou modelo…'));
    await user.click(await screen.findByRole('button', { name: '866557080235742' }));
    await user.click(screen.getByRole('button', { name: 'Vincular e avançar →' }));
    await screen.findByText('Selecionar plano e forma de pagamento');
    const call = api.fetch.mock.calls.find(([path]) => path === '/trackers/9/link-vehicle')!;
    expect(call[1].method).toBe('POST');
    expect(JSON.parse(call[1].body)).toMatchObject({ vehicle_id: 7, install_location: location.trim() || null });
    expect(api.fetch.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(0);
  });

  it('mantém o local informado se a vinculação falhar', async () => {
    render(<VehicleOnboardingWizard {...props()} />);
    const user = await openEquipmentStep();
    await user.type(screen.getByRole('textbox', { name: 'Local de instalação' }), 'Porta-luvas');
    await user.click(screen.getByPlaceholderText('Buscar por IMEI, marca ou modelo…'));
    await user.click(await screen.findByRole('button', { name: '866557080235742' }));
    const original = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation((path: string) => path.endsWith('/link-vehicle')
      ? Promise.reject(new Error('Equipamento indisponível')) : original(path));
    await user.click(screen.getByRole('button', { name: 'Vincular e avançar →' }));
    expect(await screen.findByText('Equipamento indisponível')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Local de instalação' })).toHaveValue('Porta-luvas');
  });

  it('limpa o local quando o assistente é fechado e reaberto', async () => {
    const handlers = props();
    const { rerender } = render(<VehicleOnboardingWizard {...handlers} />);
    const user = await openEquipmentStep();
    await user.type(screen.getByRole('textbox', { name: 'Local de instalação' }), 'Painel');
    rerender(<VehicleOnboardingWizard {...handlers} open={false} />);
    rerender(<VehicleOnboardingWizard {...handlers} />);
    await openEquipmentStep();
    expect(screen.getByRole('textbox', { name: 'Local de instalação' })).toHaveValue('');
  });

  it('sugere marca e modelo já cadastrados ao digitar', async () => {
    const original = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation(async (path: string, options: RequestInit = {}) => {
      if (path === '/vehicles/brand-model-options') return {
        marcas: [{ nome: 'YAMAHA', total: 3 }, { nome: 'HONDA', total: 1 }],
        modelos: [{ marca: 'YAMAHA', nome: 'XTZ 250 LANDER', total: 2 }, { marca: 'HONDA', nome: 'CG 160', total: 1 }],
      };
      return original(path, options);
    });
    const user = userEvent.setup();
    render(<VehicleOnboardingWizard {...props()} />);
    await user.type(screen.getByRole('combobox', { name: 'Marca' }), 'y');
    await user.click(await screen.findByRole('option', { name: 'YAMAHA' }));
    const modelo = screen.getByRole('combobox', { name: 'Modelo' });
    await user.type(modelo, 'c');
    // Modelo de outra marca não aparece para YAMAHA.
    expect(screen.queryByRole('option', { name: 'CG 160' })).not.toBeInTheDocument();
    await user.clear(modelo);
    await user.type(modelo, 'x');
    await user.click(screen.getByRole('option', { name: 'XTZ 250 LANDER' }));
    await user.type(screen.getByPlaceholderText('ABC1D23'), 'SYX6E75');
    await user.click(screen.getByRole('button', { name: 'Cadastrar e avançar →' }));
    await screen.findByText('Vincular equipamento de rastreamento');
    const call = api.fetch.mock.calls.find(([path]) => path === '/vehicles')!;
    expect(JSON.parse(call[1].body)).toMatchObject({ brand: 'YAMAHA', model: 'XTZ 250 LANDER' });
  });

  it('cliente sem dia no cadastro: usa o dia dos outros contratos e envia no contrato', async () => {
    const original = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation(async (path: string, options: RequestInit = {}) => {
      if (path === '/trackers/billing-day-suggestion?vehicle_id=7') {
        return { dia: 10, origem: 'contrato_ativo', contrato_id: 243, alternativas: [] };
      }
      if (path === '/plans') return [{ id: 5, name: 'Plano de teste', price: 64.99, billing_interval_months: 1 }];
      if (path === '/contracts') return { id: 8 };
      return original(path, options);
    });
    render(<VehicleOnboardingWizard {...props()} />);
    const user = await openEquipmentStep();
    await user.click(screen.getByPlaceholderText('Buscar por IMEI, marca ou modelo…'));
    await user.click(await screen.findByRole('button', { name: '866557080235742' }));
    await user.click(screen.getByRole('button', { name: 'Vincular e avançar →' }));
    await user.click(await screen.findByRole('button', { name: /Plano de teste/ }));
    expect(await screen.findByText(/Igual aos outros contratos do cliente \(#243\)/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Dia do vencimento' })).toHaveValue('10');
    expect(screen.queryByText(/Não configurado no cadastro do cliente/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirmar contratação ✓' }));
    const call = api.fetch.mock.calls.find(([path]) => path === '/contracts')!;
    expect(JSON.parse(call[1].body)).toMatchObject({ vehicle_id: 7, billing_day: 10 });
  });

  it('cria as parcelas uma única vez e mantém Sicredi ao repetir um registro de carnê', async () => {
    const original = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation(async (path: string, options: RequestInit = {}) => {
      if (path === '/sicredi/status') return { habilitado: true, ambiente: 'sandbox', erro_configuracao: null };
      if (path === '/plans') return [{ id: 5, name: 'Plano de teste', price: 64.99, billing_interval_months: 1 }];
      if (path === '/contracts') return { id: 8 };
      if (path === '/billings/parcelar') return [{ id: 11 }, { id: 12 }];
      if (path === '/sicredi/carne/lote') throw new Error('Registro temporariamente indisponível');
      return original(path, options);
    });
    render(<VehicleOnboardingWizard {...props()} />);
    const user = await openEquipmentStep();
    await user.click(screen.getByPlaceholderText('Buscar por IMEI, marca ou modelo…'));
    await user.click(await screen.findByRole('button', { name: '866557080235742' }));
    await user.click(screen.getByRole('button', { name: 'Vincular e avançar →' }));
    await user.click(await screen.findByRole('button', { name: /Plano de teste/ }));
    await user.click(screen.getByRole('button', { name: /Carnê.*parcelas/ }));
    await user.click(screen.getByRole('radio', { name: /Registrar no Sicredi/ }));
    await user.click(screen.getByRole('button', { name: 'Confirmar contratação ✓' }));
    await screen.findByText('Registro temporariamente indisponível');
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(api.fetch.mock.calls.filter(([path]) => path === '/billings/parcelar')).toHaveLength(1);
    expect(JSON.parse(api.fetch.mock.calls.find(([path]) => path === '/billings/parcelar')![1].body)).toMatchObject({ banco: 'sicredi', somente_sistema: false });
    const registros = api.fetch.mock.calls.filter(([path]) => path === '/sicredi/carne/lote');
    expect(registros).toHaveLength(2);
    expect(registros.map(([, options]) => JSON.parse(options.body).billing_ids)).toEqual([[11, 12], [11, 12]]);
    expect(api.fetch.mock.calls.some(([path]) => path.startsWith('/ailos/'))).toBe(false);
  });
});
