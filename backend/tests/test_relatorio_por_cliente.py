"""Relatório de cobranças de UM cliente: tudo em aberto ou tudo que ele pagou."""
import csv
from datetime import date
from decimal import Decimal
from io import BytesIO, StringIO

import pytest
from pypdf import PdfReader

from app.models.billing import Billing
from app.models.enums import BillingStatus

URL = '/api/v1/exports/billings-report'


def _cobranca(db, cliente, titulo, valor, vencimento, status, *, pago_em=None, payer=None, sgr=None):
    b = Billing(
        client_id=cliente.id, payer_client_id=payer.id if payer else None, title=titulo,
        billing_type='recorrente', amount=Decimal(str(valor)), due_date=vencimento, status=status,
        payment_date=pago_em, paid_amount=Decimal(str(valor)) if pago_em else None,
        sgr_payload={'cod_boleto': sgr, 'nosso_numero': sgr} if sgr else None,
    )
    db.add(b)
    db.commit()
    return b


@pytest.fixture()
def cobrancas(db, cliente, outro_cliente):
    _cobranca(db, cliente, 'Vencida antiga', 10, date(2025, 3, 10), BillingStatus.OVERDUE)
    _cobranca(db, cliente, 'Futura', 20, date(2099, 1, 10), BillingStatus.PENDING)
    _cobranca(db, cliente, 'Ja paga', 40, date(2025, 2, 10), BillingStatus.PAID, pago_em=date(2025, 2, 9))
    _cobranca(db, cliente, 'Cancelada', 80, date(2025, 4, 10), BillingStatus.CANCELED)
    _cobranca(db, outro_cliente, 'De outro', 160, date(2025, 3, 10), BillingStatus.OVERDUE)


def _csv(http, **params):
    r = http.get(URL, params={'fmt': 'csv', **params})
    assert r.status_code == 200, r.text
    return list(csv.DictReader(StringIO(r.content.decode('utf-8-sig')), delimiter=';'))


def _pdf(http, **params):
    r = http.get(URL, params={'fmt': 'pdf', **params})
    assert r.status_code == 200, r.text
    return '\n'.join(p.extract_text() for p in PdfReader(BytesIO(r.content)).pages)


def test_em_aberto_soma_vencidas_e_futuras_so_do_cliente(http, cliente, cobrancas):
    linhas = _csv(http, client_id=cliente.id, situacao='aberta', periodo_por='vencimento')

    assert {ln['Cliente'] for ln in linhas} == {cliente.name}
    assert {ln['Vencimento'] for ln in linhas} == {'10/03/2025', '10/01/2099'}


def test_pdf_em_aberto_identifica_o_cliente_e_a_cobranca(http, cliente, cobrancas):
    texto = _pdf(http, client_id=cliente.id, situacao='aberta', periodo_por='vencimento')

    assert 'Cobranças em Aberto' in texto and 'TODO O PERÍODO' in texto
    assert f'Cliente: {cliente.name}' in texto and cliente.cpf_cnpj in texto
    assert 'Vencida antiga' in texto and 'Futura' in texto
    assert 'Ja paga' not in texto and 'Cancelada' not in texto and 'De outro' not in texto
    assert 'R$ 30,00' in texto


def test_pdf_pagas_do_cliente(http, cliente, cobrancas):
    texto = _pdf(http, client_id=cliente.id, situacao='paga', periodo_por='pagamento')

    assert 'Cobranças Pagas' in texto and 'Ja paga' in texto and 'R$ 40,00' in texto
    assert 'Vencida antiga' not in texto
    assert 'Agrupado por cliente' not in texto


def test_cobranca_de_terceiro_aparece_para_quem_paga(http, db, cliente, outro_cliente):
    _cobranca(db, cliente, 'Paga por outro', 70, date(2025, 3, 10), BillingStatus.OVERDUE, payer=outro_cliente)

    assert 'Paga por outro' in _pdf(http, client_id=outro_cliente.id, situacao='aberta', periodo_por='vencimento')
    assert _csv(http, client_id=cliente.id, situacao='aberta', periodo_por='vencimento') == []


def test_boleto_sgr_agrupado_nao_cita_so_uma_placa(http, db, cliente):
    for placa in ('AAA1A11', 'BBB2B22'):
        _cobranca(db, cliente, f'Boleto SGR 2976 - {placa}', 50, date(2025, 3, 10), BillingStatus.OVERDUE, sgr='2976')

    texto = _pdf(http, client_id=cliente.id, situacao='aberta', periodo_por='vencimento')

    assert 'Boleto SGR 2976 (2 cobranças)' in texto and 'AAA1A11' not in texto and 'R$ 100,00' in texto


def test_cliente_inexistente_ou_removido_nao_vira_relatorio_vazio(http, db, cliente):
    assert http.get(URL, params={'client_id': 999999}).status_code == 404
    cliente.is_deleted = True
    db.commit()
    assert http.get(URL, params={'client_id': cliente.id}).status_code == 404


def test_sem_cliente_o_pdf_continua_com_a_coluna_cliente(http, cliente, outro_cliente, cobrancas):
    texto = _pdf(http, situacao='aberta', periodo_por='vencimento')

    assert cliente.name in texto and outro_cliente.name in texto
    assert 'Referente a' not in texto
