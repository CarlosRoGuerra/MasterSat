from __future__ import annotations

from datetime import date
from decimal import Decimal

from app.models.billing import Billing
from app.models.client_charge_item import ClientChargeItem
from app.models.contract import Contract
from app.models.enums import BillingStatus


CONTRACTS_PREFIX = "/api/v1/contracts"
BILLING_CLOSURE_PREFIX = "/api/v1/billing-closure"


def test_contract_with_pending_charge_item_cannot_be_soft_deleted(http, db, contrato):
    pending_item = ClientChargeItem(
        client_id=contrato.client_id,
        contract_id=contrato.id,
        vehicle_id=contrato.vehicle_id,
        tracker_id=contrato.tracker_id,
        title="Instalação pendente",
        quantity=1,
        unit_price=Decimal("150.00"),
        total_amount=Decimal("150.00"),
        installment_count=1,
        start_date=date(2025, 5, 1),
        active=True,
        status="ativo",
    )
    db.add(pending_item)
    db.commit()

    response = http.delete(f"{CONTRACTS_PREFIX}/{contrato.id}")

    assert response.status_code == 409
    assert response.json() == {
        "detail": (
            f"Contrato possui lançamento ativo ainda não faturado "
            f"(#{pending_item.id}). Fature ou remova o lançamento antes de excluir o contrato."
        )
    }
    db.refresh(contrato)
    assert contrato.is_deleted is False
    assert contrato.status == "ativo"


def test_active_legacy_charge_already_fully_billed_does_not_block_contract_delete(
    http, db, contrato,
):
    billed_item = ClientChargeItem(
        client_id=contrato.client_id,
        contract_id=contrato.id,
        title="Serviço já faturado",
        quantity=1,
        unit_price=Decimal("50.00"),
        total_amount=Decimal("50.00"),
        installment_count=1,
        start_date=date(2025, 5, 1),
        active=True,
        status="ativo",
    )
    db.add(billed_item)
    db.flush()
    db.add(Billing(
        contract_id=contrato.id,
        client_id=contrato.client_id,
        item_id=billed_item.id,
        title=billed_item.title,
        billing_type="item",
        installment_number=1,
        installment_total=1,
        amount=Decimal("50.00"),
        due_date=date(2025, 5, 15),
        status=BillingStatus.PENDING,
        period_label="05/2025",
    ))
    db.commit()

    response = http.delete(f"{CONTRACTS_PREFIX}/{contrato.id}")

    assert response.status_code == 200
    db.refresh(contrato)
    assert contrato.is_deleted is True


def test_partially_billed_active_charge_still_blocks_contract_delete(
    http, db, contrato,
):
    partial_item = ClientChargeItem(
        client_id=contrato.client_id,
        contract_id=contrato.id,
        title="Serviço parcialmente faturado",
        quantity=1,
        unit_price=Decimal("100.00"),
        total_amount=Decimal("100.00"),
        installment_count=2,
        start_date=date(2025, 5, 1),
        active=True,
        status="ativo",
    )
    db.add(partial_item)
    db.flush()
    db.add(Billing(
        contract_id=contrato.id,
        client_id=contrato.client_id,
        item_id=partial_item.id,
        title=partial_item.title,
        billing_type="item",
        installment_number=1,
        installment_total=2,
        amount=Decimal("50.00"),
        due_date=date(2025, 5, 15),
        status=BillingStatus.PENDING,
        period_label="05/2025",
    ))
    db.commit()

    response = http.delete(f"{CONTRACTS_PREFIX}/{contrato.id}")

    assert response.status_code == 409
    db.refresh(contrato)
    assert contrato.is_deleted is False


def _simulate(http) -> dict:
    response = http.get(
        f"{BILLING_CLOSURE_PREFIX}/simulate",
        params={"reference_month": "2025-05"},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _pendencia_contrato(contrato, motivo: str) -> dict:
    return {
        "tipo": "contrato",
        "contract_id": contrato.id,
        "event_id": None,
        "client_id": contrato.client_id,
        "client_name": "João Silva",
        "vehicle_plate": "ABC1D23",
        "motivo": motivo,
    }


# Um cadastro removido tira só o contrato dele do fechamento (RT-01): antes a
# prévia respondia 409 para todos os clientes.
def test_simulation_skips_active_contract_with_deleted_vehicle(
    http, db, contrato, veiculo,
):
    veiculo.is_deleted = True
    db.commit()

    body = _simulate(http)

    assert body["items"] == []
    assert body["pendencias_cadastro"] == [_pendencia_contrato(
        contrato, f"Contrato #{contrato.id} referencia veículo removido #{veiculo.id}.",
    )]


def test_simulation_skips_active_contract_with_deleted_tracker(
    http, db, contrato, rastreador_instalado,
):
    rastreador_instalado.is_deleted = True
    db.commit()

    body = _simulate(http)

    assert body["items"] == []
    assert body["pendencias_cadastro"] == [_pendencia_contrato(
        contrato,
        f"Contrato #{contrato.id} referencia rastreador removido #{rastreador_instalado.id}.",
    )]


def test_simulation_skips_active_contract_with_deleted_payer(
    http, db, contrato, outro_cliente,
):
    contrato.interveniente_client_id = outro_cliente.id
    outro_cliente.is_deleted = True
    db.commit()

    body = _simulate(http)

    assert body["items"] == []
    assert body["pendencias_cadastro"] == [_pendencia_contrato(
        contrato,
        f"Responsável financeiro #{outro_cliente.id} do contrato #{contrato.id} não está disponível.",
    )]


def test_simulation_skips_active_contract_with_deleted_plan(
    http, db, contrato, plan,
):
    plan.is_deleted = True
    db.commit()

    body = _simulate(http)

    assert body["items"] == []
    assert body["pendencias_cadastro"] == [_pendencia_contrato(
        contrato, f"Contrato #{contrato.id} referencia plano removido #{plan.id}.",
    )]


def test_simulation_skips_active_contract_with_deleted_client(
    http, db, contrato, cliente,
):
    cliente.is_deleted = True
    db.commit()

    body = _simulate(http)

    assert body["items"] == []
    assert body["pendencias_cadastro"] == [_pendencia_contrato(
        contrato, f"Contrato #{contrato.id} referencia cliente removido #{cliente.id}.",
    )]


def test_deleted_client_does_not_block_closure_of_other_clients(
    http, db, contrato, cliente, outro_cliente, plan,
):
    """Caso de produção de 01/12/2026: contrato #13 do cliente removido #1."""
    outro_contrato = Contract(
        client_id=outro_cliente.id,
        plan_id=plan.id,
        start_date=date(2024, 1, 15),
        status="ativo",
        billing_day=15,
    )
    db.add(outro_contrato)
    cliente.is_deleted = True
    db.commit()

    body = _simulate(http)
    assert [item["contract_id"] for item in body["items"]] == [outro_contrato.id]
    assert [p["contract_id"] for p in body["pendencias_cadastro"]] == [contrato.id]

    # A tela manda a seleção exata; um contrato que virou pendência depois da
    # prévia continua fora, sem derrubar a geração dos demais.
    response = http.post(
        f"{BILLING_CLOSURE_PREFIX}/generate",
        params={"reference_month": "2025-05", "contract_ids": [outro_contrato.id, contrato.id]},
    )

    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["generated"] == 1
    assert [p["contract_id"] for p in payload["pendencias_cadastro"]] == [contrato.id]
    assert {b.contract_id for b in db.query(Billing).all()} == {outro_contrato.id}


def test_uninstall_fee_with_deleted_payer_is_left_out_without_blocking(
    http, db, contrato, uninstall_event, outro_cliente,
):
    uninstall_event.payer_client_id = outro_cliente.id
    outro_cliente.is_deleted = True
    db.commit()

    body = _simulate(http)

    assert body["uninstall_events"] == []
    assert [item["contract_id"] for item in body["items"]] == [contrato.id]
    assert body["pendencias_cadastro"] == [{
        "tipo": "taxa_desinstalacao",
        "contract_id": contrato.id,
        "event_id": uninstall_event.id,
        "client_id": contrato.client_id,
        "client_name": "João Silva",
        "vehicle_plate": "ABC1D23",
        "motivo": (
            f"Responsável financeiro #{outro_cliente.id} do evento "
            f"#{uninstall_event.id} não está disponível."
        ),
    }]

    response = http.post(
        f"{BILLING_CLOSURE_PREFIX}/generate",
        params={"reference_month": "2025-05"},
    )

    assert response.status_code == 200, response.text
    assert response.json()["uninstall_events_processed"] == 0
    db.refresh(uninstall_event)
    assert uninstall_event.billing_id is None
    assert uninstall_event.status == "pending"


def test_deleted_contract_is_ignored_by_recurring_closure(http, db, contrato):
    contrato.is_deleted = True
    contrato.status = "cancelado"
    db.commit()

    response = http.get(
        f"{BILLING_CLOSURE_PREFIX}/simulate",
        params={"reference_month": "2025-05"},
    )

    assert response.status_code == 200
    assert response.json()["items"] == []
    assert response.json()["to_generate"] == 0


def test_uninstall_snapshot_survives_deleted_contract_and_keeps_historical_due_day(
    http, db, contrato, uninstall_event,
):
    uninstall_event.payer_client_id = contrato.client_id
    contrato.is_deleted = True
    contrato.status = "cancelado"
    db.commit()

    response = http.post(
        f"{BILLING_CLOSURE_PREFIX}/generate",
        params={"reference_month": "2025-05"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["generated"] == 0
    assert payload["uninstall_events_processed"] == 1
    db.refresh(uninstall_event)
    billing = db.get(Billing, uninstall_event.billing_id)
    assert billing is not None
    assert billing.due_date == date(2025, 5, contrato.billing_day)


def test_simulation_rejects_legacy_pending_charge_linked_to_deleted_contract(
    http, db, contrato,
):
    legacy_item = ClientChargeItem(
        client_id=contrato.client_id,
        contract_id=contrato.id,
        title="Serviço legado pendente",
        quantity=1,
        unit_price=Decimal("50.00"),
        total_amount=Decimal("50.00"),
        installment_count=1,
        start_date=date(2025, 5, 1),
        active=True,
        status="ativo",
    )
    db.add(legacy_item)
    db.flush()
    contrato.is_deleted = True
    contrato.status = "cancelado"
    db.commit()

    response = http.get(
        f"{BILLING_CLOSURE_PREFIX}/simulate",
        params={"reference_month": "2025-05"},
    )

    assert response.status_code == 409
    assert response.json() == {
        "detail": (
            f"Lançamento #{legacy_item.id} está ativo, mas referencia contrato "
            f"removido #{contrato.id}. Reconcilie o lançamento antes do fechamento."
        )
    }


def test_simulation_ignores_fully_billed_legacy_item_of_deleted_contract(
    http, db, contrato,
):
    legacy_item = ClientChargeItem(
        client_id=contrato.client_id,
        contract_id=contrato.id,
        title="Serviço legado faturado",
        quantity=1,
        unit_price=Decimal("50.00"),
        total_amount=Decimal("50.00"),
        installment_count=1,
        start_date=date(2025, 5, 1),
        active=True,
        status="ativo",
    )
    db.add(legacy_item)
    db.flush()
    db.add(Billing(
        contract_id=contrato.id,
        client_id=contrato.client_id,
        item_id=legacy_item.id,
        title=legacy_item.title,
        billing_type="item",
        installment_number=1,
        installment_total=1,
        amount=Decimal("50.00"),
        due_date=date(2025, 5, 15),
        status=BillingStatus.PENDING,
        period_label="05/2025",
    ))
    contrato.is_deleted = True
    contrato.status = "cancelado"
    db.commit()

    response = http.get(
        f"{BILLING_CLOSURE_PREFIX}/simulate",
        params={"reference_month": "2025-05"},
    )

    assert response.status_code == 200
    assert response.json()["charge_items"] == []


def test_inconsistent_legacy_item_aborts_generation_before_any_billing(
    http, db, cliente, plan, contrato,
):
    valid_contract = Contract(
        client_id=cliente.id,
        plan_id=plan.id,
        start_date=date(2025, 5, 1),
        status="ativo",
        billing_day=15,
    )
    db.add(valid_contract)
    db.flush()
    legacy_item = ClientChargeItem(
        client_id=contrato.client_id,
        contract_id=contrato.id,
        title="Serviço legado pendente",
        quantity=1,
        unit_price=Decimal("50.00"),
        total_amount=Decimal("50.00"),
        installment_count=1,
        start_date=date(2025, 5, 1),
        active=True,
        status="ativo",
    )
    db.add(legacy_item)
    contrato.is_deleted = True
    contrato.status = "cancelado"
    db.commit()
    billings_before = db.query(Billing).count()

    response = http.post(
        f"{BILLING_CLOSURE_PREFIX}/generate",
        params={"reference_month": "2025-05"},
    )

    assert response.status_code == 409
    assert db.query(Billing).count() == billings_before
