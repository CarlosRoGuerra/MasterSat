"""
Emissão de NFS-e pelo **Emissor Nacional** (Sefin Nacional / SNNFSe), REST.

Substitui ``nfse_joinville.py``: em **20/07/2026** Joinville encerrou a emissão
pelo sistema municipal e passou a exigir o Emissor Nacional (antecipando a
Resolução CGSN nº 189/2026). O sintoma no webservice antigo é o erro **E930**
("Emissão bloqueada. A data de emissão ultrapassa o limite permitido"), que
ocorre com QUALQUER data — inclusive datas que já emitiram com sucesso. O portal
municipal segue ativo apenas para apuração do ISS.

Diferenças em relação ao módulo antigo:
  - Documento: **DPS** (Declaração de Prestação de Serviços), leiaute nacional
    v1.01, namespace ``http://www.sped.fazenda.gov.br/nfse``.
  - Transporte: REST. ``POST /nfse`` com o XML **assinado, gzipado e em base64**.
    Geração é SÍNCRONA — a resposta já traz a NFS-e ou a rejeição.
  - Autenticação: **mTLS** com certificado ICP-Brasil (e-CNPJ A1). Ao contrário
    do webservice municipal, aqui o certificado é OBRIGATÓRIO, tanto para a
    conexão quanto para assinar a DPS.

Referências (baixadas de gov.br/nfse em 22/07/2026):
  - Manual das APIs do Emissor Público Nacional v1.2
  - Esquemas XSD v1.01 (20260209) — versionados em ``schemas/nfse_nacional/``
"""
from __future__ import annotations

import base64
import datetime as dt
import gzip
import logging
import re
from contextlib import contextmanager
from decimal import Decimal
from functools import lru_cache
from pathlib import Path

import requests
from lxml import etree
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.billing import Billing
from app.models.client import Client
from app.models.nfse_nota import NfseNota
from app.services import nfse_emissao

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Constantes do padrão nacional
# ---------------------------------------------------------------------------
NS_NFSE = 'http://www.sped.fazenda.gov.br/nfse'
_NS = {'n': NS_NFSE}

# tpAmb: 1 = produção (nota com valor fiscal!), 2 = produção restrita (testes)
_AMBIENTES = {
    'producao': ('1', 'https://sefin.nfse.gov.br/SefinNacional'),
    'producao_restrita': ('2', 'https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional'),
}

# ADN (Ambiente de Dados Nacional) — de onde se baixa o DANFSE (PDF da nota).
#
# COMPROVADO (05/08/2026, sondando os dois ambientes com o certificado):
# a rota antiga `GET {sefin}/DANFSe` responde 501 com a mensagem oficial
# "Este serviço foi movido para {adn}/danfse/docs/index.html" — ou seja, o
# prefixo /danfse no ADN é o endereço correto. O que varia é a disponibilidade:
#   • produção restrita → Kestrel devolve 404 em TODA rota /danfse (inclusive na
#     página de documentação que o próprio governo indica). O serviço não está
#     implantado nesse ambiente; não é documento apagado.
#   • produção → o ADN está no ar (raiz e swagger respondem), mas o prefixo
#     /danfse volta 503 do balanceador, sem servidor no pool.
_ADN = {
    'producao': 'https://adn.nfse.gov.br',
    'producao_restrita': 'https://adn.producaorestrita.nfse.gov.br',
}

# Consulta pública — funciona sem certificado e serve o PDF pelo navegador.
# É a saída manual quando o serviço de DANFSE do ADN está indisponível.
_CONSULTA_PUBLICA = {
    'producao': 'https://www.nfse.gov.br/consultapublica/?chave={chave}',
    'producao_restrita': 'https://www.producaorestrita.nfse.gov.br/consultapublica/?chave={chave}',
}

_SCHEMA_DIR = Path(__file__).parent / 'schemas' / 'nfse_nacional'

# Fuso de Brasília (UTC-3). O container roda em UTC; dhEmi é TSDateTimeUTC e
# precisa do offset explícito.
_TZ_BRASILIA = dt.timezone(dt.timedelta(hours=-3))


def _instante_emissao(agora: dt.datetime | None = None) -> dt.datetime:
    """dhEmi da DPS: alguns segundos no passado, sem sair do dia de hoje.

    A Sefin recusa com E0008 ("data de emissão posterior à data do seu
    processamento") quando o relógio dela está atrás do nosso — visto em
    30/11/2026 com ~8 s de diferença e o nosso relógio sincronizado. dCompet é a
    data deste mesmo instante, então o recuo nunca pode cruzar a meia-noite.
    """
    agora = (agora or dt.datetime.now(_TZ_BRASILIA)).replace(microsecond=0)
    recuado = agora - dt.timedelta(seconds=max(0, settings.nfse_nac_dhemi_recuo_segundos))
    return max(recuado, agora.replace(hour=0, minute=0, second=0))


class NfseError(Exception):
    """Erro de configuração/estado — nada foi enviado à Sefin Nacional."""


class NfseApiError(Exception):
    """Rejeição da Sefin Nacional ou falha de transporte."""

    def __init__(self, message: str, codigo: str | None = None, status_code: int | None = None):
        self.codigo = codigo
        self.status_code = status_code
        super().__init__(message)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _ambiente(ambiente: str | None = None) -> tuple[str, str]:
    try:
        return _AMBIENTES[ambiente or settings.nfse_nac_ambiente]
    except KeyError:
        raise NfseError(
            f'NFSE_NAC_AMBIENTE inválido: {settings.nfse_nac_ambiente!r} '
            '(use producao|producao_restrita)'
        ) from None


def _only_digits(value: str | None) -> str:
    return ''.join(c for c in (value or '') if c.isdigit())


def _norm(value: str | None, max_len: int) -> str:
    return (value or '').strip()[:max_len]


def _fmt_valor(value) -> str:
    return f'{Decimal(str(value or 0)):.2f}'


def _sub(pai: etree._Element, tag: str, texto: str | None = None) -> etree._Element:
    """SubElement no namespace da NFS-e nacional (todos os elementos são qualificados)."""
    el = etree.SubElement(pai, f'{{{NS_NFSE}}}{tag}')
    if texto is not None:
        el.text = texto
    return el


def id_dps(numero_dps: str) -> str:
    """
    Id da DPS = 'DPS' + cLocEmi(7) + tpInsc(1) + inscrição(14) + série(5) + nDPS(15).

    tpInsc: 1 = CPF (completar com 000 à esquerda), 2 = CNPJ.
    """
    cnpj = _only_digits(settings.nfse_cnpj)
    return (
        'DPS'
        + settings.nfse_codigo_municipio.zfill(7)
        + '2'
        + cnpj.zfill(14)
        + settings.nfse_nac_serie.zfill(5)
        + str(numero_dps).zfill(15)
    )


# ---------------------------------------------------------------------------
# Montagem da DPS
# ---------------------------------------------------------------------------

def _montar_endereco(pai: etree._Element, client: Client) -> None:
    """<end> do tomador. Só endereço nacional — não atendemos exterior."""
    end = _sub(pai, 'end')
    nac = _sub(end, 'endNac')
    _sub(nac, 'cMun', _codigo_municipio_tomador(client))
    _sub(nac, 'CEP', _only_digits(client.zip_code))
    _sub(end, 'xLgr', _norm(client.address_line, 255))
    # <nro> é 1-1 (1 a 60 caracteres) no leiaute — não aceita vazio. Cadastro sem
    # número usa "S/N", a convenção usual para logradouro sem numeração.
    _sub(end, 'nro', _norm(client.address_number, 60) or 'S/N')
    if (client.address_complement or '').strip():
        _sub(end, 'xCpl', _norm(client.address_complement, 156))
    _sub(end, 'xBairro', _norm(client.neighborhood, 60))


def _codigo_municipio_tomador(client: Client) -> str:
    """
    Código IBGE do município do tomador. Usa o campo do cadastro quando existir;
    senão resolve pelo CEP (ViaCEP). Sem código, a Sefin rejeita a DPS.
    """
    codigo = _only_digits(getattr(client, 'city_ibge_code', None))
    if len(codigo) == 7:
        return codigo
    from app.services.nfse_joinville import _ibge_por_cep  # cache compartilhado

    codigo = _ibge_por_cep(client.zip_code) or ''
    if len(_only_digits(codigo)) != 7:
        raise NfseError(
            f'Não foi possível determinar o código IBGE do município do tomador '
            f'"{client.name}" (CEP {client.zip_code!r}). Confira o CEP no cadastro.'
        )
    return _only_digits(codigo)


def _montar_prestador(inf: etree._Element) -> None:
    prest = _sub(inf, 'prest')
    _sub(prest, 'CNPJ', _only_digits(settings.nfse_cnpj))
    # IM do prestador: COMPROVADO na produção restrita que Joinville rejeita com
    # E0120 ("IM não deve ser informado, pois não existem informações
    # complementares registradas no CNC"). Por padrão NÃO enviamos. Ligar via
    # NFSE_NAC_ENVIAR_IM só se um município exigir.
    if settings.nfse_nac_enviar_im and settings.nfse_inscricao_municipal:
        _sub(prest, 'IM', _only_digits(settings.nfse_inscricao_municipal))
    reg = _sub(prest, 'regTrib')
    # opSimpNac: 1=Não optante, 2=Optante MEI, 3=Optante ME/EPP
    _sub(reg, 'opSimpNac', settings.nfse_nac_op_simples_nacional)
    if settings.nfse_nac_op_simples_nacional == '3' and settings.nfse_nac_reg_apur_simples:
        _sub(reg, 'regApTribSN', settings.nfse_nac_reg_apur_simples)
    # regEspTrib: 0=Nenhum
    _sub(reg, 'regEspTrib', settings.nfse_nac_regime_especial)


def _montar_tomador(inf: etree._Element, client: Client) -> None:
    toma = _sub(inf, 'toma')
    doc = _only_digits(client.cpf_cnpj)
    if (client.type or 'pf').lower() == 'pf':
        _sub(toma, 'CPF', doc.zfill(11))
    else:
        _sub(toma, 'CNPJ', doc.zfill(14))
    _sub(toma, 'xNome', _norm(client.name, 300))
    _montar_endereco(toma, client)
    if (client.phone or '').strip():
        _sub(toma, 'fone', _only_digits(client.phone))
    if (client.email or '').strip():
        _sub(toma, 'email', _norm(client.email, 80))


def _montar_servico(inf: etree._Element, billing: Billing,
                    cod_trib_nacional: str | None = None,
                    discriminacao: str | None = None) -> None:
    serv = _sub(inf, 'serv')
    loc = _sub(serv, 'locPrest')
    _sub(loc, 'cLocPrestacao', settings.nfse_codigo_municipio)
    cserv = _sub(serv, 'cServ')
    # cTribNac: código da lista de serviços NACIONAL (6 dígitos), selecionável por
    # emissão conforme o serviço (110201 monitoramento / 140101 manutenção /
    # 150307 locação). Aceita formato "11.02.01" e normaliza para "110201".
    codigo = _only_digits(cod_trib_nacional) or settings.nfse_nac_cod_trib_nacional
    _sub(cserv, 'cTribNac', codigo)
    _sub(cserv, 'xDescServ', _norm(
        discriminacao if discriminacao is not None else billing.title or settings.nfse_discriminacao_padrao, 2000))
    if settings.nfse_nac_cod_nbs:
        _sub(cserv, 'cNBS', settings.nfse_nac_cod_nbs)


def _montar_valores(inf: etree._Element, billing: Billing) -> None:
    valores = _sub(inf, 'valores')
    vserv = _sub(valores, 'vServPrest')
    _sub(vserv, 'vServ', _fmt_valor(billing.amount))

    trib = _sub(valores, 'trib')
    mun = _sub(trib, 'tribMun')
    # tribISSQN: 1=Operação tributável, 2=Imunidade, 3=Exportação, 4=Não incidência
    _sub(mun, 'tribISSQN', settings.nfse_nac_trib_issqn)
    # tpRetISSQN: 1=Não retido, 2=Retido pelo tomador, 3=Retido pelo intermediário
    _sub(mun, 'tpRetISSQN', settings.nfse_nac_tipo_ret_issqn)

    # totTrib é um <choice>. COMPROVADO na produção restrita: para optante do
    # Simples (MEI/ME/EPP) NÃO se pode usar indTotTrib — dá E0712 ("Para ME/EPP
    # o indicador de valor total de tributos não pode ser informado"); tem que
    # ser pTotTribSN (percentual aproximado dos tributos do Simples). Para não
    # optante, mantém indTotTrib=0 (Decreto 8.264/2014).
    tot = _sub(trib, 'totTrib')
    if settings.nfse_nac_op_simples_nacional in ('2', '3'):
        _sub(tot, 'pTotTribSN', settings.nfse_nac_perc_trib_simples or '0.00')
    else:
        _sub(tot, 'indTotTrib', '0')


def validar_cadastro_tomador(client: Client) -> None:
    """
    Confere o cadastro do cliente antes de montar a DPS. Sem isso, a falha vem
    como erro de esquema XSD ("facet 'minLength'..."), que não diz ao operador
    qual campo preencher. Só entram aqui os campos 1-1 que não têm default.
    """
    faltando: list[str] = []
    if not (client.name or '').strip():
        faltando.append('nome/razão social')
    if not _only_digits(client.cpf_cnpj):
        faltando.append('CPF/CNPJ')
    if not (client.address_line or '').strip():
        faltando.append('logradouro')
    if not (client.neighborhood or '').strip():
        faltando.append('bairro')
    if len(_only_digits(client.zip_code)) != 8:
        faltando.append('CEP (8 dígitos)')
    if faltando:
        raise NfseError(
            f'Cadastro do cliente "{client.name or getattr(client, "id", "?")}" está incompleto '
            f'para emitir NFS-e. Preencha: {", ".join(faltando)}. '
            '(Endereço sem número é aceito — vai como "S/N".)'
        )


def montar_dps(billing: Billing, client: Client, numero_dps: str,
               cod_trib_nacional: str | None = None, *,
               discriminacao: str | None = None) -> etree._Element:
    """Monta o <DPS> completo (sem assinatura) para um Billing/Client.

    ``cod_trib_nacional`` permite escolher o código de tributação por emissão
    (conforme o serviço); vazio usa o default do .env.

    A competência (dCompet) é sempre a data da emissão (dhEmi), por decisão
    da empresa em 10/2026: o mês escolhido na tela de Notas Fiscais só
    seleciona o fechamento; não vai para a nota.
    """
    tp_amb, _ = _ambiente()
    validar_cadastro_tomador(client)
    agora = _instante_emissao()

    dps = etree.Element(f'{{{NS_NFSE}}}DPS', nsmap={None: NS_NFSE})
    dps.set('versao', '1.01')
    inf = _sub(dps, 'infDPS')
    inf.set('Id', id_dps(numero_dps))

    _sub(inf, 'tpAmb', tp_amb)
    _sub(inf, 'dhEmi', agora.strftime('%Y-%m-%dT%H:%M:%S%z')[:-2] + ':' + agora.strftime('%z')[-2:])
    _sub(inf, 'verAplic', settings.nfse_nac_ver_aplic)
    _sub(inf, 'serie', settings.nfse_nac_serie)
    _sub(inf, 'nDPS', str(numero_dps))
    _sub(inf, 'dCompet', agora.date().isoformat())
    # tpEmit: 1=Prestador, 2=Tomador, 3=Intermediário
    _sub(inf, 'tpEmit', '1')
    _sub(inf, 'cLocEmi', settings.nfse_codigo_municipio)

    _montar_prestador(inf)
    _montar_tomador(inf, client)
    _montar_servico(inf, billing, cod_trib_nacional, discriminacao)
    _montar_valores(inf, billing)
    return dps


# ---------------------------------------------------------------------------
# Validação contra o XSD oficial
# ---------------------------------------------------------------------------

@lru_cache(maxsize=1)
def _schema_dps() -> etree.XMLSchema:
    return etree.XMLSchema(etree.parse(str(_SCHEMA_DIR / 'DPS_v1.01.xsd')))


# Defeito conhecido do XSD oficial v1.01: TSSerieDPS declara o pattern
# "^0{0,4}\d{1,5}$". Em XML Schema o pattern já é implicitamente ancorado, então
# ^ e $ valem como caracteres LITERAIS — nenhum valor normal passa. É o único
# tipo do esquema inteiro com âncoras, o que confirma ser engano de quem
# publicou. Ignoramos esse erro específico e validamos <serie> com a regra que
# o autor claramente quis, sem mexer no arquivo oficial (que fica idêntico ao
# baixado de gov.br e pode ser diferenciado a cada nova versão).
_SERIE_VALIDA = re.compile(r'^0{0,4}\d{1,5}$')


def _erro_do_defeito_conhecido(erro) -> bool:
    return f'{{{NS_NFSE}}}serie' in (erro.message or '') and "facet 'pattern'" in (erro.message or '')


def validar_dps(dps: etree._Element) -> None:
    """
    Valida a DPS contra o esquema oficial ANTES de enviar. Barato, e evita
    rejeição de layout na Sefin (que conta contra limites de uso).
    """
    serie = dps.findtext(f'{{{NS_NFSE}}}infDPS/{{{NS_NFSE}}}serie') or ''
    if not _SERIE_VALIDA.match(serie):
        raise NfseError(f'Série da DPS inválida: {serie!r} (esperado 1 a 5 dígitos)')

    schema = _schema_dps()
    if schema.validate(etree.ElementTree(dps)):
        return
    erros = [e for e in schema.error_log if not _erro_do_defeito_conhecido(e)]
    if erros:
        detalhe = '; '.join(f'linha {e.line}: {e.message}' for e in erros)
        raise NfseError(f'DPS inválida perante o esquema oficial v1.01 — {detalhe}')


# ---------------------------------------------------------------------------
# Certificado, assinatura e transporte
# ---------------------------------------------------------------------------

def _material_do_banco() -> tuple[bytes, bytes] | None:
    """Consulta a versão ativa em cada uso, inclusive em outros workers.

    Só ausência de cadastro permite fallback .env. Falha de banco, validade
    ou decifração bloqueia o uso para não ressuscitar um certificado antigo.
    """
    from sqlalchemy.exc import SQLAlchemyError
    from app.core.crypto import CryptoError
    from app.db.session import SessionLocal
    from app.services import nfse_certificado
    try:
        with SessionLocal() as db:
            return nfse_certificado.material_pem(db)
    except (SQLAlchemyError, CryptoError, nfse_certificado.CertificadoError) as exc:
        raise NfseError('Não foi possível utilizar o certificado NFS-e cadastrado; verifique banco, chave de decifração e validade.') from exc


def _material_certificado() -> tuple[bytes, bytes]:
    """
    (chave_pem, certificado_pem). Prioridade: certificado ATIVO cadastrado na
    tela → NFSE_CERT_PATH do .env. A versão e a validade são lidas a cada uso.
    """
    from app.services import nfse_certificado

    do_banco = _material_do_banco()
    if do_banco is not None:
        return do_banco

    if not settings.nfse_cert_path:
        raise NfseError(
            'Certificado digital obrigatório para o Emissor Nacional. '
            'Cadastre o e-CNPJ A1 na tela Notas Fiscais → Certificado, ou '
            'configure NFSE_CERT_PATH/NFSE_CERT_SENHA.'
        )
    caminho = Path(settings.nfse_cert_path)
    if not caminho.exists():
        raise NfseError(f'Certificado não encontrado em {caminho}')

    try:
        return nfse_certificado.material_arquivo(caminho, settings.nfse_cert_senha)
    except (OSError, nfse_certificado.CertificadoError) as exc:
        raise NfseError(f'Não foi possível utilizar o certificado .pfx: {exc}') from exc


@contextmanager
def _par_pem_mtls():
    """
    Escreve cert e chave em PEM temporários — o ``requests`` exige caminhos de
    arquivo para mTLS, não bytes em memória. Cada requisição possui seus
    arquivos, removidos no finally do contexto, inclusive quando há timeout.
    Renovação em paralelo nunca apaga PEM de uma requisição em andamento.
    """
    import tempfile

    key_pem, cert_pem = _material_certificado()
    with tempfile.TemporaryDirectory(prefix='nfse_mtls_') as diretorio:
        tmp = Path(diretorio)
        tmp.chmod(0o700)
        cert_file, key_file = tmp / 'cert.pem', tmp / 'key.pem'
        cert_file.write_bytes(cert_pem)
        key_file.write_bytes(key_pem)
        cert_file.chmod(0o600)
        key_file.chmod(0o600)
        yield str(cert_file), str(key_file)


NS_DSIG = 'http://www.w3.org/2000/09/xmldsig#'


def assinar_dps(dps: etree._Element) -> etree._Element:
    """Assina a DPS (XMLDSig enveloped) referenciando o Id de <infDPS>."""
    from signxml import XMLSigner, methods

    key_pem, cert_pem = _material_certificado()
    inf = dps.find(f'{{{NS_NFSE}}}infDPS')
    signer = XMLSigner(
        method=methods.enveloped,
        signature_algorithm=settings.nfse_nac_alg_assinatura,
        digest_algorithm=settings.nfse_nac_alg_digest,
        # CANONICALIZAÇÃO EXCLUSIVA (xml-exc-c14n#). COMPROVADO na produção
        # restrita: com a C14N inclusiva (padrão da NF-e) a Sefin Nacional
        # rejeita com E0714 "erro na assinatura"; com a exclusiva, aceita.
        c14n_algorithm=settings.nfse_nac_c14n,
    )
    # RN de recepção E1228: "Uso de prefixo de namespace não permitido na área
    # de dados descompactada". O signxml assina com <ds:Signature> por padrão —
    # declaramos o namespace da assinatura como default para sair
    # <Signature xmlns="http://www.w3.org/2000/09/xmldsig#">, sem prefixo.
    signer.namespaces = {None: NS_DSIG}
    assinada = signer.sign(dps, key=key_pem, cert=cert_pem, reference_uri=inf.get('Id'))
    _garantir_sem_prefixo(assinada)
    return assinada


def _garantir_sem_prefixo(dps: etree._Element) -> None:
    """
    Rede de segurança para a E1228: rejeita localmente se sobrou qualquer
    prefixo de namespace no XML assinado. Melhor falhar aqui do que levar
    rejeição da Sefin.
    """
    xml = etree.tostring(dps, encoding='unicode')
    prefixos = {
        el.tag.split('}')[0][1:] if el.tag.startswith('{') else '': el.prefix
        for el in dps.iter() if isinstance(el.tag, str)
    }
    usados = sorted({p for p in prefixos.values() if p})
    if usados:
        raise NfseError(
            f'XML da DPS saiu com prefixo(s) de namespace {usados} — a Sefin '
            f'rejeita com E1228. Verifique a configuração da assinatura. XML: {xml[:300]}'
        )


def _compactar(xml) -> str:
    """XML (str ou bytes) → gzip → base64, que é como a API recebe a DPS."""
    data = xml.encode('utf-8') if isinstance(xml, str) else xml
    return base64.b64encode(gzip.compress(data)).decode('ascii')


def _serializar_dps(dps: etree._Element) -> bytes:
    """
    Serializa a DPS assinada em bytes UTF-8 COM a declaração <?xml ... ?>.
    COMPROVADO: sem a declaração, a Sefin rejeita com E1229 ("Xml não está
    utilizando codificação UTF-8").
    """
    return etree.tostring(dps, encoding='UTF-8', xml_declaration=True)


def _descompactar(b64: str) -> str:
    return gzip.decompress(base64.b64decode(b64)).decode('utf-8')


def _post(caminho: str, payload: dict, *, ambiente: str | None = None) -> requests.Response:
    _, base = _ambiente(ambiente)
    try:
        with _par_pem_mtls() as par:
            return requests.post(
                f'{base}{caminho}',
                json=payload,
                headers={'Content-Type': 'application/json', 'Accept': 'application/json'},
                cert=par,
                timeout=settings.nfse_timeout_seconds,
            )
    except requests.RequestException as exc:
        raise NfseApiError(f'Falha de conexão com a Sefin Nacional: {exc}') from exc


def _erro_da_resposta(resp: requests.Response) -> str:
    """Extrai a mensagem de rejeição do corpo JSON da Sefin."""
    try:
        corpo = resp.json()
    except ValueError:
        return resp.text[:500]
    if isinstance(corpo, dict):
        erros = corpo.get('erros') or corpo.get('Erros') or []
        if erros:
            return '; '.join(
                f"{e.get('Codigo') or e.get('codigo')}: "
                f"{e.get('Descricao') or e.get('descricao') or e.get('Mensagem')}"
                for e in erros if isinstance(e, dict)
            )[:2000]
        for chave in ('mensagem', 'Mensagem', 'message', 'title'):
            if corpo.get(chave):
                return str(corpo[chave])[:500]
    return str(corpo)[:500]


# ---------------------------------------------------------------------------
# Fluxo principal
# ---------------------------------------------------------------------------

def emitir_nfse(db: Session, billing: Billing, client: Client,
                cod_trib_nacional: str | None = None, *,
                competencia: dt.date | None = None, discriminacao: str | None = None,
                lote_id: int | None = None) -> NfseNota:
    """Reserva exclusiva antes da rede; resultado incerto só permite consulta."""
    if not settings.nfse_enabled:
        raise NfseError('Integração NFS-e desabilitada (NFSE_ENABLED=false)')
    if settings.nfse_nac_ambiente == 'producao' and not settings.nfse_nac_producao_confirmada:
        raise NfseError('Emissão em PRODUÇÃO bloqueada: defina NFSE_NAC_PRODUCAO_CONFIRMADA=true.')
    if (client.issue_invoice or 'sim') == 'nao':
        raise NfseError('Cliente configurado para NÃO emitir nota fiscal.')
    # ``competencia`` segue na assinatura (interface comum com o provedor
    # municipal e lotes antigos), mas a nota usa sempre a data da emissão.
    competencia = _instante_emissao().date()
    descricao = _norm(discriminacao if discriminacao is not None else
                      billing.title or settings.nfse_discriminacao_padrao, 2000)
    codigo = _only_digits(cod_trib_nacional) or settings.nfse_nac_cod_trib_nacional
    nota, token = nfse_emissao.reservar(
        db, billing.id, lote_id=lote_id, provedor='nacional', ambiente=settings.nfse_nac_ambiente,
        competencia=competencia, discriminacao=descricao, codigo_servico=codigo,
        numero_rps=str(billing.id), serie_rps=settings.nfse_nac_serie,
        prestador_cnpj=_only_digits(settings.nfse_cnpj), prestador_im=settings.nfse_inscricao_municipal,
        codigo_municipio=settings.nfse_codigo_municipio, dps_id=id_dps(str(billing.id)),
    )
    if token is None:
        return nota  # recuperação/consulta é explícita: nunca outro POST
    nota_id = nota.id
    try:
        try:
            nfse_emissao.validar_identidade(nota, provedor='nacional', ambiente=settings.nfse_nac_ambiente,
                serie_rps=settings.nfse_nac_serie, prestador_cnpj=_only_digits(settings.nfse_cnpj),
                codigo_municipio=settings.nfse_codigo_municipio)
        except ValueError as exc:
            raise NfseError(str(exc)) from exc
        dps = montar_dps(billing, client, nota.numero_rps, nota.codigo_servico,
                         discriminacao=nota.discriminacao)
        validar_dps(dps)
        xml_bytes = _serializar_dps(assinar_dps(dps))
    except Exception as exc:
        nfse_emissao.atualizar(db, nota_id, token, status='erro', erro_tipo='local',
                              erro_mensagem=str(exc)[:2000])
        raise
    if not nfse_emissao.marcar_envio(db, nota_id, token, xml_bytes.decode('utf-8'),
                                   discriminacao=_texto(dps, 'xDescServ'), codigo_servico=_texto(dps, 'cTribNac'),
                                   competencia=dt.date.fromisoformat(_texto(dps, 'dCompet'))):
        db.refresh(nota)
        return nota
    try:
        with nfse_emissao.heartbeat(db, nota_id, token):
            resp = _post('/nfse', {'dpsXmlGZipB64': _compactar(xml_bytes)}, ambiente=nota.ambiente)
        if resp.status_code not in (200, 201):
            mensagem = _erro_da_resposta(resp)
            # Só mensagem fiscal estruturada de validação prova rejeição.
            # HTTP 409/5xx, gateway, timeout e corpo inválido são ambíguos.
            try:
                corpo = resp.json()
            except ValueError:
                corpo = {}
            erros = (corpo.get('erros') or corpo.get('Erros')) if isinstance(corpo, dict) else None
            estruturados = (isinstance(erros, list) and bool(erros) and all(
                isinstance(e, dict) and (e.get('Descricao') or e.get('descricao') or e.get('Mensagem'))
                for e in erros))
            # Uma indicação de documento já existente exige consulta, mesmo
            # quando o gateway utiliza HTTP 400 em vez de 409.
            duplicada = any(trecho in mensagem.lower() for trecho in (
                'duplic', 'já exist', 'ja exist', 'já gerad', 'ja gerad', 'já emit', 'ja emit'))
            rejeicao = resp.status_code in (400, 422) and estruturados and not duplicada
            nfse_emissao.atualizar(db, nota_id, token,
                status='erro' if rejeicao else 'desconhecido',
                erro_tipo='rejeicao' if rejeicao else 'desconhecido',
                erro_codigo=str(resp.status_code), erro_mensagem=mensagem[:2000],
                xml_retorno=resp.text)
            raise NfseApiError(f'Sefin Nacional (HTTP {resp.status_code}): {mensagem}',
                               status_code=resp.status_code)
        corpo = resp.json()
        nfse_b64 = corpo.get('nfseXmlGZipB64') or corpo.get('NfseXmlGZipB64')
        if not nfse_b64:
            raise NfseApiError('Sefin Nacional não devolveu o XML da NFS-e; consultar DPS.')
        xml_nfse = _descompactar(nfse_b64)
        dados = _dados_nfse(xml_nfse, corpo, nota.ambiente)
        return nfse_emissao.atualizar(db, nota_id, token, **dados)
    except Exception as exc:
        db.rollback()
        db.refresh(nota)
        # A rejeição estruturada acima já foi classificada e persistida.
        if nota.tentativa_id == token and nota.status not in ('emitida', 'erro'):
            nfse_emissao.atualizar(db, nota_id, token, status='desconhecido',
                                  erro_tipo='desconhecido', erro_mensagem=str(exc)[:2000])
        if isinstance(exc, NfseApiError):
            raise
        raise NfseApiError(f'Desfecho desconhecido; consulte a DPS: {exc}') from exc


def _dados_nfse(xml_nfse: str, corpo: dict, ambiente: str | None) -> dict:
    """Parse isolado para nunca sujar entidade ORM antes da escrita com fencing."""
    temporaria = NfseNota(ambiente=ambiente)
    _aplicar_nfse(temporaria, xml_nfse, corpo)
    if not temporaria.numero_nfse or not temporaria.chave_acesso:
        raise NfseApiError('XML recebido sem número/chave da NFS-e; desfecho desconhecido.')
    return {**{key: getattr(temporaria, key) for key in (
        'numero_nfse', 'data_emissao', 'chave_acesso', 'link_visualizacao', 'status',
        'erro_codigo', 'erro_mensagem')}, 'xml_retorno': xml_nfse, 'erro_tipo': None}


def consultar(db: Session, nota: NfseNota) -> NfseNota:
    """Reconcilia a identidade DPS original. 404 nunca autoriza reenvio automático."""
    if nota.status == 'emitida':
        return nota
    if nota.status == 'erro' and nota.erro_tipo in nfse_emissao.ERROS_REPROCESSAVEIS:
        # Rejeição fiscal estruturada ou falha antes do envio: a DPS não existe
        # na Sefin, e o 404 da consulta só confirmaria isso. Consultar aqui
        # rebaixava a recusa a "desconhecido" e travava a reemissão (30/11/2026).
        return nota
    token = nfse_emissao.reservar_consulta(db, nota)
    if token is None:
        db.refresh(nota)
        return nota
    nota_id = nota.id
    try:
        if nota.provedor != 'nacional' or not nota.ambiente or not nota.dps_id:
            raise NfseError('Identidade fiscal legada incompleta; reconciliação manual necessária.')
        with nfse_emissao.heartbeat(db, nota_id, token):
            chave = nota.chave_acesso
            if not chave:
                _, base = _ambiente(nota.ambiente)
                with _par_pem_mtls() as par:
                    resp = requests.get(f'{base}/dps/{nota.dps_id}', headers={'Accept': 'application/json'},
                                        cert=par, timeout=settings.nfse_timeout_seconds)
                if resp.status_code != 200:
                    raise NfseApiError(f'Consulta DPS inconclusiva (HTTP {resp.status_code}); não reenviar.',
                                       status_code=resp.status_code)
                corpo = resp.json()
                chave = corpo.get('chaveAcesso') or corpo.get('ChaveAcesso')
                if not chave:
                    raise NfseApiError('Consulta DPS não retornou chave; não reenviar.')
            xml_nfse = consultar_por_chave(chave, ambiente=nota.ambiente)
        return nfse_emissao.atualizar(db, nota_id, token,
                                     **_dados_nfse(xml_nfse, {'chaveAcesso': chave}, nota.ambiente))
    except Exception as exc:
        nfse_emissao.atualizar(db, nota_id, token, status='desconhecido',
                              erro_tipo='desconhecido', erro_mensagem=str(exc)[:2000])
        if isinstance(exc, (NfseError, NfseApiError)):
            raise
        raise NfseApiError(f'Consulta DPS inconclusiva: {exc}') from exc


def _aplicar_nfse(nota: NfseNota, xml_nfse: str, corpo: dict) -> None:
    """Extrai os dados da NFS-e gerada e marca a nota como emitida."""
    raiz = etree.fromstring(xml_nfse.encode('utf-8'))
    inf = raiz.find(f'.//{{{NS_NFSE}}}infNFSe')

    chave = corpo.get('chaveAcesso') or corpo.get('ChaveAcesso')
    if inf is not None:
        chave = chave or inf.get('Id', '').removeprefix('NFS')
        nota.numero_nfse = _texto(inf, 'nNFSe')
        data = _texto(inf, 'dhProc') or _texto(inf, 'dhEmi')
        if data:
            try:
                nota.data_emissao = dt.datetime.fromisoformat(data)
            except ValueError:
                pass
    nota.chave_acesso = chave
    if chave:
        # Estava fixo no portal de produção: nota emitida em teste virava link
        # quebrado, porque a consulta pública de cada ambiente é separada.
        nota.link_visualizacao = url_consulta_publica(chave, ambiente=nota.ambiente)
    nota.status = 'emitida'
    nota.erro_codigo = None
    nota.erro_mensagem = None


def _texto(no: etree._Element, tag: str) -> str | None:
    achado = no.find(f'.//{{{NS_NFSE}}}{tag}')
    return achado.text if achado is not None else None


def consultar_por_chave(chave_acesso: str, *, ambiente: str | None = None) -> str:
    """GET /nfse/{chaveAcesso} — devolve o XML da NFS-e."""
    _, base = _ambiente(ambiente)
    try:
        with _par_pem_mtls() as par:
            resp = requests.get(
                f'{base}/nfse/{chave_acesso}',
                headers={'Accept': 'application/json'},
                cert=par,
                timeout=settings.nfse_timeout_seconds,
            )
    except requests.RequestException as exc:
        raise NfseApiError(f'Falha de conexão com a Sefin Nacional: {exc}') from exc

    if resp.status_code != 200:
        raise NfseApiError(
            f'Consulta falhou (HTTP {resp.status_code}): {_erro_da_resposta(resp)}',
            status_code=resp.status_code,
        )
    corpo = resp.json()
    b64 = corpo.get('nfseXmlGZipB64') or corpo.get('NfseXmlGZipB64')
    return _descompactar(b64) if b64 else str(corpo)


def baixar_danfse(chave_acesso: str, *, ambiente: str | None = None) -> bytes:
    """
    Baixa o DANFSE (PDF visual da NFS-e) do ADN, via mTLS. É a versão
    "modelada"/imprimível da nota — o que se envia ao tomador.

    GET {adn}/danfse/{chave} → application/pdf. O endereço vem da própria
    mensagem de 501 do serviço antigo em {sefin}/DANFSe (ver nota em _ADN);
    a disponibilidade, porém, é instável do lado do governo.
    """
    base = _ADN.get(ambiente or settings.nfse_nac_ambiente)
    if not base:
        raise NfseError(
            f'NFSE_NAC_AMBIENTE inválido para DANFSE: {settings.nfse_nac_ambiente!r}'
        )
    try:
        with _par_pem_mtls() as par:
            resp = requests.get(
                f'{base}/danfse/{chave_acesso}',
                headers={'Accept': 'application/pdf'},
                cert=par,
                timeout=settings.nfse_timeout_seconds,
            )
    except requests.RequestException as exc:
        raise NfseApiError(f'Falha ao baixar o DANFSE: {exc}') from exc

    if resp.status_code != 200 or 'pdf' not in resp.headers.get('Content-Type', '').lower():
        raise NfseApiError(_erro_danfse(resp, chave_acesso, ambiente=ambiente), status_code=resp.status_code)
    return resp.content


def url_consulta_publica(chave_acesso: str, *, ambiente: str | None = None) -> str | None:
    """Endereço da consulta pública da nota — abre no navegador, sem certificado."""
    modelo = _CONSULTA_PUBLICA.get(ambiente or settings.nfse_nac_ambiente)
    return modelo.format(chave=chave_acesso) if modelo else None


def _erro_danfse(resp, chave_acesso: str, *, ambiente: str | None = None) -> str:
    """
    Traduz a falha do ADN em algo acionável.

    O ADN devolve página HTML nos erros de infraestrutura; jogar esse HTML na
    tela (era o que acontecia) não diz nada ao operador. Em toda falha a nota
    em si continua íntegra: o que faltou foi só a representação em PDF.
    """
    restrita = (ambiente or settings.nfse_nac_ambiente) == 'producao_restrita'
    ambiente = 'produção restrita (teste)' if restrita else 'produção'
    consulta = url_consulta_publica(chave_acesso)
    saida = (
        f' A nota está emitida e o XML continua disponível; o PDF também pode ser '
        f'baixado na consulta pública: {consulta}'
    ) if consulta else ''

    if resp.status_code == 404:
        if restrita:
            return (
                'O governo não disponibiliza o serviço de DANFSE na produção '
                'restrita — só em produção. Nada de errado com a nota: ela foi '
                'emitida e o XML está disponível.'
            )
        return (
            f'O ADN não encontrou o DANFSE desta nota (HTTP 404).{saida}'
        )
    if resp.status_code in (502, 503, 504):
        return (
            f'O serviço de DANFSE do governo (ADN de {ambiente}) está sem servidor '
            f'disponível no momento (HTTP {resp.status_code}) — o resto do ADN está '
            f'no ar, é só esse serviço que caiu. Tente de novo mais tarde.{saida}'
        )
    if resp.status_code in (401, 403):
        return (
            f'O ADN recusou o certificado (HTTP {resp.status_code}). Verifique se o '
            'certificado cadastrado está válido na aba Certificado.'
        )
    # Outros casos: mostra o corpo, mas sem HTML.
    corpo = re.sub(r'<[^>]+>', ' ', resp.text or '')
    corpo = ' '.join(corpo.split())[:200]
    return f'DANFSE indisponível (HTTP {resp.status_code}). {corpo}{saida}'.strip()
