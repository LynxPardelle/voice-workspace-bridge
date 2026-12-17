"""Confirmación local de un código oído en un dispositivo propio. Solo administradores."""
import argparse
import getpass
import json
import os
import re
import secrets
import tempfile
import time
from pathlib import Path

import boto3

from handler import digest, key, get


def proposal(table, code, now):
    if not re.fullmatch("[1-9][0-9]{5}", code):
        raise ValueError()
    lookup = "C#" + digest(code)
    item = get(table, lookup)
    binding, deadline = item.get("binding", ""), item.get("expires", 0)
    if not re.fullmatch("B#[0-9a-f]{64}", binding) or deadline <= now:
        raise ValueError()
    return lookup, binding, deadline


def consume(table, offer, now, expires=None, proof=None):
    lookup, binding, deadline = offer
    if deadline <= now or (expires is not None and expires <= now):
        raise ValueError()
    row = {**key(binding), "enabled": True}
    if expires is not None:
        row["expires"] = expires
    if proof is not None:
        row["linkProof"] = proof
    # La propuesta no puede cambiar de dispositivo ni de vigencia durante la reserva local.
    table.meta.client.transact_write_items(TransactItems=[
        {"Delete": {"TableName": table.name, "Key": key(lookup),
                    "ConditionExpression": "#exp = :end AND #exp > :now AND #bind = :binding",
                    "ExpressionAttributeNames": {"#exp": "expires", "#bind": "binding"},
                    "ExpressionAttributeValues": {":end": deadline, ":now": now, ":binding": binding}}},
        {"Put": {"TableName": table.name, "Item": row, "ConditionExpression": "attribute_not_exists(pk)"}},
    ])
    return binding


def confirm(table, code, now, expires=None):
    """Alta temporal de la prueba IAM, sin reservar un alias físico."""
    return consume(table, proposal(table, code, now), now, expires)


def revoke(table, binding, proof=None):
    if not re.fullmatch("B#[0-9a-f]{64}", binding):
        raise ValueError()
    condition = "attribute_not_exists(#proof)" if proof is None else "#proof = :proof"
    values = {":no": False}
    if proof is not None:
        values[":proof"] = proof
    table.update_item(Key=key(binding), UpdateExpression="SET #e = :no",
                      ConditionExpression="attribute_exists(pk) AND " + condition,
                      ExpressionAttributeNames={"#e": "enabled", "#proof": "linkProof"},
                      ExpressionAttributeValues=values)


def reserve(local, table, binding):
    # Publicar el archivo completo una sola vez, sin sustituir una reserva concurrente.
    row = {"table": table.name, "binding": binding, "nonce": secrets.token_hex(32)}
    out = tempfile.NamedTemporaryFile(mode="w", encoding="utf8", dir=local.parent, delete=False)
    try:
        with out:
            json.dump(row, out)
            out.flush()
            os.fsync(out.fileno())
        os.link(out.name, local)
    finally:
        Path(out.name).unlink()
    return row


def reference(local, table):
    row = json.loads(local.read_text(encoding="utf8"))
    if row["table"] != table.name or not re.fullmatch("B#[0-9a-f]{64}", row["binding"]):
        raise ValueError()
    return row


def fingerprint(local, row):
    nonce = row.get("nonce", "")
    if not re.fullmatch("[0-9a-f]{64}", nonce):
        raise ValueError()
    return digest(row["table"], local.name, row["binding"], nonce)


def recovered(table, local, row, now):
    # Solo la transacción de esta reserva conoce la huella. El ID del vínculo no basta.
    expected = fingerprint(local, row)
    active = get(table, row["binding"])
    if not active:
        return False
    if (active.get("enabled") is not True or active.get("expires", now + 1) <= now
            or active.get("linkProof") != expected):
        raise ValueError()
    return True


def pair_device(table, local, read_code, clock=time.time):
    row = reference(local, table) if local.exists() else None
    if row and recovered(table, local, row, int(clock())):
        return "Vinculación original verificada. Se conservó el dispositivo del alias."
    code = read_code()
    offer = proposal(table, code, int(clock()))
    binding = offer[1]
    if row:
        # Tras una interrupción se admite un código vigente solo del mismo dispositivo.
        if row["binding"] != binding:
            raise ValueError()
    else:
        if get(table, binding) or offer[2] <= int(clock()):
            raise ValueError()
        row = reserve(local, table, binding)
    try:
        consume(table, offer, int(clock()), proof=fingerprint(local, row))
    except Exception:
        # El servidor pudo confirmar antes de perderse la respuesta. No repetir a ciegas.
        if not recovered(table, local, row, int(clock())):
            raise
    return "Vinculación confirmada."


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("pair", "revoke"))
    parser.add_argument("--config", required=True)
    parser.add_argument("--alias", required=True)
    args = parser.parse_args()
    if not re.fullmatch("[a-z0-9_-]{1,32}", args.alias):
        raise ValueError()
    path = Path(args.config).resolve()
    config = json.loads(path.read_text(encoding="utf-8-sig"))
    table = boto3.resource("dynamodb", region_name=config["region"]).Table(config["table"])
    local = path.with_name("echo-" + args.alias + ".local.json")
    if args.action == "pair":
        print(pair_device(table, local, lambda: getpass.getpass("Código del dispositivo propio: ")))
    else:
        row = reference(local, table)
        # Los archivos antiguos solo pueden revocar filas anteriores al comprobante local.
        proof = fingerprint(local, row) if "nonce" in row else None
        revoke(table, row["binding"], proof)
        print("Dispositivo revocado.")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Verifica el código, el alias y el estado antes de repetir.")
