"""Sugestões de marca e modelo a partir dos veículos já cadastrados.

Pedido do operacional: ao digitar a marca ou o modelo no cadastro do veículo,
o sistema deve mostrar o que já existe, para não criar grafias diferentes do
mesmo modelo. O campo continua livre: a rota só devolve sugestões.
"""
from __future__ import annotations

from app.models.vehicle import Vehicle

PREFIX = '/api/v1/vehicles'


def _veiculo(db, cliente, placa, marca, modelo, excluido=False):
    v = Vehicle(client_id=cliente.id, plate=placa, brand=marca, model=modelo, is_deleted=excluido)
    db.add(v)
    db.commit()
    return v


def test_agrupa_grafias_e_ordena_pelos_mais_usados(http, db, cliente):
    _veiculo(db, cliente, 'AAA1A11', 'YAMAHA', 'XTZ 250 LANDER')
    _veiculo(db, cliente, 'AAA1A12', 'Yamaha', 'xtz 250  lander')
    _veiculo(db, cliente, 'AAA1A13', ' YAMAHA ', 'FAZER 250')
    _veiculo(db, cliente, 'AAA1A14', 'HONDA', 'CG 160')
    _veiculo(db, cliente, 'AAA1A15', 'FIAT', 'UNO', excluido=True)
    _veiculo(db, cliente, 'AAA1A16', None, 'BAU REFRIGERADO')

    r = http.get(f'{PREFIX}/brand-model-options')
    assert r.status_code == 200, r.text
    body = r.json()

    marcas = {m['nome']: m['total'] for m in body['marcas']}
    assert marcas['YAMAHA'] == 3 and marcas['HONDA'] == 1
    assert 'FIAT' not in marcas  # veículo excluído não sugere nada
    assert 'Yamaha' not in marcas  # uma grafia só por marca
    assert body['marcas'][0]['nome'] == 'YAMAHA'  # a mais usada primeiro

    modelos = {(m['marca'], m['nome']): m['total'] for m in body['modelos']}
    assert modelos[('YAMAHA', 'XTZ 250 LANDER')] == 2  # espaços e maiúsculas não separam
    assert modelos[('YAMAHA', 'FAZER 250')] == 1
    assert modelos[('HONDA', 'CG 160')] == 1
    assert modelos[(None, 'BAU REFRIGERADO')] == 1
    assert not any(nome == 'UNO' for _, nome in modelos)


# Um fixture http por teste: o override de usuário é global no app, então
# dois fixtures no mesmo teste fazem os dois clientes usarem o último usuário.
def test_operacional_ve_as_sugestoes(http_op, db, cliente):
    _veiculo(db, cliente, 'BBB2B22', 'VW', 'GOL')
    r = http_op.get(f'{PREFIX}/brand-model-options')
    assert r.status_code == 200, r.text
    assert r.json()['marcas'] == [{'nome': 'VW', 'total': 1}]


def test_usuario_cliente_nao_ve_as_sugestoes(http_cliente):
    assert http_cliente.get(f'{PREFIX}/brand-model-options').status_code == 403


def test_sem_veiculos_devolve_listas_vazias(http):
    assert http.get(f'{PREFIX}/brand-model-options').json() == {'marcas': [], 'modelos': []}
