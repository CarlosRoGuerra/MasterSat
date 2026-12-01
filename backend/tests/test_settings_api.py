"""Testes das configurações de mensagens (/settings/mensagens)."""
from __future__ import annotations

PREFIX = '/api/v1/settings/mensagens'


def test_retorna_padrao_quando_nada_salvo(http):
    r = http.get(PREFIX)
    assert r.status_code == 200
    body = r.json()
    assert '{NOME}' in body['msg_boleto']
    assert '{VENCIMENTO}' in body['msg_boleto_assunto']
    assert 'PDF está anexado' in body['msg_boleto_email']
    assert '{LINK_BOLETO}' not in body['msg_boleto_email']


def test_email_e_whatsapp_tem_mensagens_independentes(http):
    whatsapp = 'WhatsApp: {LINK_BOLETO}'
    email = 'Olá {NOME}, segue seu boleto em anexo.'
    assert http.put(PREFIX, json={'msg_boleto': whatsapp, 'msg_boleto_email': email}).status_code == 200
    body = http.get(PREFIX).json()
    assert body['msg_boleto'] == whatsapp
    assert body['msg_boleto_email'] == email


def test_salva_e_devolve_template_customizado(http):
    novo = 'Oi {NOME}! Boleto de {VALOR} vence em {VENCIMENTO}. Código: {CODIGO_BARRAS}'
    r = http.put(PREFIX, json={'msg_boleto': novo})
    assert r.status_code == 200
    assert r.json()['msg_boleto'] == novo
    # persiste no GET e mantém o assunto padrão
    body = http.get(PREFIX).json()
    assert body['msg_boleto'] == novo
    assert '{VENCIMENTO}' in body['msg_boleto_assunto']

    # segunda gravação sobrescreve (update, não duplica)
    r2 = http.put(PREFIX, json={'msg_boleto': 'v2 {NOME}'})
    assert r2.json()['msg_boleto'] == 'v2 {NOME}'


def test_chave_desconhecida_ignorada(http):
    r = http.put(PREFIX, json={'msg_boleto_assunto': 'Assunto novo'})
    assert r.status_code == 200
    assert r.json()['msg_boleto_assunto'] == 'Assunto novo'


def test_operacional_nao_edita(http_op):
    assert http_op.put(PREFIX, json={'msg_boleto': 'x'}).status_code == 403


# ---------------------------------------------------------------------------
# IntegrityError — UNIQUE(key)
# ---------------------------------------------------------------------------
#
# put_mensagens faz um upsert manual (SELECT pela chave; INSERT só se não
# achar). Isso não é atômico: duas gravações concorrentes da mesma chave
# podem ambas cair no INSERT e disputar o UNIQUE de `system_settings.key`.

def _bypass_precheck_for_system_setting(monkeypatch):
    from sqlalchemy.orm import Query as SAQuery

    from app.models.system_setting import SystemSetting

    original_first = SAQuery.first

    def fake_first(self):
        descriptions = self.column_descriptions
        if descriptions and descriptions[0].get('type') is SystemSetting:
            return None
        return original_first(self)

    monkeypatch.setattr(SAQuery, 'first', fake_first)


def test_concurrent_save_same_key_returns_409_not_500(http, db, monkeypatch):
    from app.models.system_setting import SystemSetting

    db.add(SystemSetting(key='msg_boleto', value='já salvo por outra sessão'))
    db.commit()
    _bypass_precheck_for_system_setting(monkeypatch)

    r = http.put(PREFIX, json={'msg_boleto': 'tentativa concorrente'})

    assert r.status_code == 409
    assert 'unique' not in r.json()['detail'].lower()


def test_session_stays_usable_after_conflict(http, db, monkeypatch):
    from app.models.system_setting import SystemSetting

    db.add(SystemSetting(key='msg_boleto', value='já salvo por outra sessão'))
    db.commit()
    _bypass_precheck_for_system_setting(monkeypatch)

    r = http.put(PREFIX, json={'msg_boleto': 'tentativa concorrente'})
    assert r.status_code == 409

    assert db.query(SystemSetting).filter(SystemSetting.key == 'msg_boleto').count() == 1
    r2 = http.get(PREFIX)
    assert r2.status_code == 200


# ---------------------------------------------------------------------------
# /settings/nfse — texto da discriminação da NFS-e (pedido de 01/12/2026)
# ---------------------------------------------------------------------------

NFSE = '/api/v1/settings/nfse'


def test_nfse_texto_padrao_tem_o_mes_como_variavel(http_fin):
    body = http_fin.get(NFSE).json()
    assert body['nfse_discriminacao'] == (
        'MENSALIDADE REFERENTE AO MÊS {MES_REFERENTE} DETALHAMENTO CONSTA NA FATURA (BOLETO)'
    )
    assert body['padrao'] == body['nfse_discriminacao']


def test_nfse_texto_salvo_e_apagar_volta_ao_padrao(http):
    novo = 'MONITORAMENTO VEICULAR REF. {MES_REFERENTE}'
    r = http.put(NFSE, json={'nfse_discriminacao': f'  {novo}  '})
    assert r.status_code == 200
    assert r.json()['nfse_discriminacao'] == novo
    assert http.get(NFSE).json()['nfse_discriminacao'] == novo

    assert http.put(NFSE, json={'nfse_discriminacao': 'v2 {MES_REFERENTE}'}).json()['nfse_discriminacao'] == 'v2 {MES_REFERENTE}'

    restaurado = http.put(NFSE, json={'nfse_discriminacao': '   '}).json()
    assert restaurado['nfse_discriminacao'] == restaurado['padrao']


# Uma fixture de usuário por teste: as fixtures http* compartilham o override
# de autenticação, e a última criada vale para todas.
def test_nfse_texto_acima_do_limite_da_nota(http):
    assert http.put(NFSE, json={'nfse_discriminacao': 'x' * 2001}).status_code == 422


def test_nfse_texto_financeiro_le_mas_nao_altera(http_fin):
    assert http_fin.get(NFSE).status_code == 200
    assert http_fin.put(NFSE, json={'nfse_discriminacao': 'x'}).status_code == 403


def test_nfse_texto_operacional_nao_acessa(http_op):
    assert http_op.get(NFSE).status_code == 403
