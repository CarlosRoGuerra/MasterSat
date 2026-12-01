"""Pedido do cliente (01/12/2026): no fechamento "Todos" não podem vir os
carnês e as mensalidades já cobrados.

1. Boleto importado do SGR leva a etiqueta do mês do SERVIÇO e vence no mês
   seguinte. Pela etiqueta o mês do vencimento parecia descoberto e o
   fechamento oferecia uma mensalidade por cima (carnês 283, 539 e 142).
2. O Excel trazia também o que já tinha sido gerado; agora segue a tela.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from io import BytesIO

from openpyxl import load_workbook

from app.models.billing import Billing
from app.models.contract import Contract
from app.models.enums import BillingStatus

PREFIX = '/api/v1/billing-closure'
JUNHO = {'reference_month': '2025-06'}  # o contrato da fixture vence dia 15


def _boleto(db, contrato, *, sgr: bool, status=BillingStatus.PENDING, tipo='recorrente',
            etiqueta='05/2025', vencimento=date(2025, 6, 15)) -> Billing:
    b = Billing(
        contract_id=contrato.id, client_id=contrato.client_id, amount=Decimal('64.99'),
        due_date=vencimento, status=status, billing_type=tipo, period_label=etiqueta,
        title='Boleto SGR 1405 - PMX0B34' if sgr else 'Serviço avulso',
        sgr_payload={'origem': 'teste'} if sgr else None,
    )
    db.add(b)
    db.commit()
    return b


def _item(http, contrato):
    r = http.get(PREFIX + '/simulate', params=JUNHO)
    assert r.status_code == 200, r.text
    return next(i for i in r.json()['items'] if i['contract_id'] == contrato.id)


def test_boleto_do_sgr_que_vence_no_mes_ja_cobre_o_mes(http, db, contrato):
    _boleto(db, contrato, sgr=True)
    assert _item(http, contrato)['already_generated'] is True
    gerado = http.post(PREFIX + '/generate', params={**JUNHO, 'contract_ids': contrato.id})
    assert gerado.status_code == 200, gerado.text
    assert gerado.json()['generated'] == 0
    assert db.query(Billing).filter(Billing.contract_id == contrato.id).count() == 1


def test_avulso_do_sgr_tambem_cobre(http, db, contrato):
    _boleto(db, contrato, sgr=True, tipo='avulsa', etiqueta='08/2025')
    assert _item(http, contrato)['already_generated'] is True


def test_boleto_do_sgr_cancelado_nao_cobre(http, db, contrato):
    _boleto(db, contrato, sgr=True, status=BillingStatus.CANCELED)
    assert _item(http, contrato)['already_generated'] is False


def test_avulso_do_proprio_sistema_no_mes_nao_cobre_a_mensalidade(http, db, contrato):
    _boleto(db, contrato, sgr=False, tipo='avulsa')
    assert _item(http, contrato)['already_generated'] is False


def test_boleto_do_sgr_de_outro_mes_nao_cobre(http, db, contrato):
    _boleto(db, contrato, sgr=True, etiqueta='03/2025', vencimento=date(2025, 4, 15))
    assert _item(http, contrato)['already_generated'] is False


def _linhas_excel(resposta) -> list[list]:
    assert resposta.status_code == 200, resposta.text
    sheet = load_workbook(BytesIO(resposta.content))['Fechamento']
    return [[c.value for c in row] for row in sheet.iter_rows(min_row=5, max_row=sheet.max_row - 1)]


def test_excel_traz_so_o_que_vai_ser_gerado_e_segue_mostrar_ja_geradas(http, db, contrato, outro_cliente, plan):
    outro_contrato = Contract(client_id=outro_cliente.id, plan_id=plan.id, start_date=date(2024, 1, 15),
                              status='ativo', billing_day=15)
    db.add(outro_contrato)
    db.commit()
    _boleto(db, contrato, sgr=True)  # contrato já cobrado em 06/2025
    assert _item(http, outro_contrato)['already_generated'] is False

    so_a_gerar = _linhas_excel(http.get(PREFIX + '/simulate/xlsx', params=JUNHO))
    assert [(linha[1], linha[7]) for linha in so_a_gerar] == [(outro_cliente.name, 'A gerar')]

    com_gerados = _linhas_excel(http.get(PREFIX + '/simulate/xlsx', params={**JUNHO, 'incluir_ja_gerados': 'true'}))
    assert sorted(linha[7] for linha in com_gerados) == ['A gerar', 'Já gerado']
