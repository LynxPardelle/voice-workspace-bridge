"""Administrator only. Confirm a code heard on a known device or revoke that binding."""
import argparse
import getpass
import json
import re
import time
from pathlib import Path

import boto3

from handler import digest, key, get


def confirm(table, code, now, expires=None):
    if not re.fullmatch("[1-9][0-9]{5}", code):
        raise ValueError()
    lookup = "C#" + digest(code)
    proposal = get(table, lookup)
    binding = proposal.get("binding", "")
    if not re.fullmatch("B#[0-9a-f]{64}", binding) or proposal.get("expires", 0) <= now:
        raise ValueError()
    row = {**key(binding), "enabled": True}
    if expires:
        row["expires"] = expires
    table.meta.client.transact_write_items(TransactItems=[
        {"Delete": {"TableName": table.name, "Key": key(lookup),
                    "ConditionExpression": "#exp > :now AND #bind = :binding",
                    "ExpressionAttributeNames": {"#exp": "expires", "#bind": "binding"},
                    "ExpressionAttributeValues": {":now": now, ":binding": binding}}},
        {"Put": {"TableName": table.name, "Item": row, "ConditionExpression": "attribute_not_exists(pk)"}},
    ])
    return binding


def revoke(table, binding):
    if not re.fullmatch("B#[0-9a-f]{64}", binding):
        raise ValueError()
    table.update_item(Key=key(binding), UpdateExpression="SET #e = :no",
                      ConditionExpression="attribute_exists(pk)",
                      ExpressionAttributeNames={"#e": "enabled"}, ExpressionAttributeValues={":no": False})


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
        if local.exists():
            raise ValueError()
        code = getpass.getpass("Código del dispositivo propio: ")
        info = get(table, "C#" + digest(code))
        binding = info.get("binding", "")
        if not re.fullmatch("B#[0-9a-f]{64}", binding):
            raise ValueError()
        # Save the revocation reference first. An interrupted call remains recoverable.
        with local.open("x", encoding="utf8") as out:
            json.dump({"binding": binding, "table": config["table"]}, out)
        if confirm(table, code, int(time.time())) != binding:
            raise ValueError()
        print("Vinculación confirmada.")
    else:
        row = json.loads(local.read_text(encoding="utf8"))
        if row["table"] != config["table"]:
            raise ValueError()
        revoke(table, row["binding"])
        print("Dispositivo revocado.")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Verifica el código, el alias y el estado antes de repetir.")
