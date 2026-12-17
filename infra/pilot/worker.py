"""Sondeo local acotado del piloto. Solo permite consultar indicadores de lectura."""
import argparse
import json
import os
import re
import secrets
import subprocess
import sys
import time
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARTITION = "HOST#pilot"
LOCAL = ("home", "probeRequest", "host", "target", "device")
PATTERNS = {
    "region": r"[a-z]{2}(?:-[a-z]+){1,2}-[0-9]+",
    "roleArn": r"arn:aws(?:-us-gov|-cn)?:iam::[0-9]{12}:role/[A-Za-z0-9+=,.@_/-]{1,512}",
    "table": r"[A-Za-z0-9_.-]{3,255}",
    "probeRequest": r"[A-Za-z0-9_-]{1,96}",
    **dict.fromkeys(("host", "target", "device"), r"[a-z0-9][a-z0-9._-]{0,95}"),
}
PROGRESS = {
    "codex": {"codex_verified"},
    "chatgpt": {"chatgpt_stale"},
}


def load_config(path):
    config = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if not isinstance(config, dict):
        raise ValueError()
    config.setdefault("interval", 10)
    if config.keys() != PATTERNS.keys() | {"home", "interval"}:
        raise ValueError()
    for field, pattern in PATTERNS.items():
        if not isinstance(config[field], str) or not re.fullmatch(pattern, config[field]):
            raise ValueError()
    if not isinstance(config["home"], str) or not Path(config["home"]).is_absolute():
        raise ValueError()
    if type(config["interval"]) is not int or not 1 <= config["interval"] <= 60:
        raise ValueError()
    return config


def connect(config):
    import boto3
    from botocore.config import Config

    settings = Config(connect_timeout=4, read_timeout=8, ignore_configured_endpoint_urls=True,
                      retries={"mode": "standard", "total_max_attempts": 2})
    region = config["region"]
    sts = boto3.client("sts", region_name=region, config=settings)
    credentials = sts.assume_role(
        RoleArn=config["roleArn"], RoleSessionName="vwb-pilot-" + secrets.token_hex(6),
        DurationSeconds=3600,
    )["Credentials"]
    session = boto3.Session(
        region_name=region,
        aws_access_key_id=credentials["AccessKeyId"],
        aws_secret_access_key=credentials["SecretAccessKey"],
        aws_session_token=credentials["SessionToken"],
    )
    return session.resource("dynamodb", config=settings).Table(config["table"])


def read_status(config, product, task, timeout):
    """El hijo recibe referencias del operador y dos enumeraciones. Nunca recibe la fila."""
    data = {name: config[name] for name in LOCAL}
    data.update(product=product, task=task)
    env = {k: v for k, v in os.environ.items()
           if not k.upper().startswith(("AWS_", "BOTO_"))
           and k.upper() not in {"NODE_OPTIONS", "NODE_PATH", "OPENAI_API_KEY"}}
    try:
        out = subprocess.run(
            ["node", "packages/runtimes/pilot/run.mjs"],
            cwd=ROOT, env=env, input=json.dumps(data).encode("utf-8"), shell=False,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout, check=True,
        )
        return json.loads(out.stdout) if len(out.stdout) <= 128 else "unavailable"
    except (OSError, ValueError, subprocess.SubprocessError):
        return "unavailable"


def epoch(value):
    return type(value) in (int, Decimal) and 0 < value < 10**11 and value == int(value)


def validated_result(raw, product, task, now):
    """El estado de Desktop conserva su hora de observación incluso al repetir la consulta."""
    if product == "chatgpt" and task == "progress" and isinstance(raw, dict):
        observed = raw.get("observedAt")
        if (raw.keys() == {"status", "observedAt"} and raw["status"] in ("chatgpt_idle", "chatgpt_active")
                and type(observed) is int and epoch(observed) and 0 <= now - observed <= 900):
            return raw["status"], observed
    allowed = PROGRESS[product] if task == "progress" else {"has_pending", "none_pending"}
    return (raw if isinstance(raw, str) and raw in allowed else "unavailable"), now


def key(sk):
    return {"pk": PARTITION, "sk": sk}


def conflict(error):
    response = getattr(error, "response", {})
    code = response.get("Error", {}).get("Code")
    return code == "ConditionalCheckFailedException" or (
        code == "TransactionCanceledException" and
        any(reason.get("Code") == "ConditionalCheckFailed"
            for reason in response.get("CancellationReasons", []))
    )


class Worker:
    def __init__(self, table, config, clock=time.time, reader=read_status):
        self.table = table
        self.config = config
        self.clock = clock
        self.reader = reader
        self.seen = None
        self.cursor = None
        self.counts = dict(polls=0, done=0, expired=0, cleaned=0, skipped=0, errors=0)

    def heartbeat(self):
        now = int(self.clock())
        if self.seen is None or now - self.seen >= 60:
            self.table.put_item(Item={**key("HEALTH"), "seen": now, "expires": now + 180})
            self.seen = now

    def get(self, sk):
        fields = ("enabled", "expires") if sk.startswith("B#") else (
            "pk", "sk", "binding", "product", "task", "phase", "deadline", "expires", "lease",
        )
        names = {"#" + k: k for k in fields}
        return self.table.get_item(
            Key=key(sk), ConsistentRead=True,
            ProjectionExpression=", ".join(names), ExpressionAttributeNames=names,
        ).get("Item", {})

    def active(self, binding):
        entry = self.get(binding)
        expiry = entry.get("expires")
        return entry.get("enabled") is True and (
            "expires" not in entry or (epoch(expiry) and expiry > int(self.clock()))
        )

    def transition(self, job, owner, now, outcome=None):
        # El chequeo de la asociación participa en la misma transacción que el cambio.
        names = {"#" + k: k for k in
                 ("phase", "binding", "product", "task", "expires", "deadline", "owner", "lease")}
        values = {":" + k: job[k] for k in ("binding", "product", "task", "expires", "deadline")}
        values.update({":owner": owner, ":now": now, ":running": "running"})
        condition = ("#binding = :binding AND #product = :product AND #task = :task AND "
                     "#expires = :expires AND #deadline = :deadline AND "
                     "#expires > :now AND #deadline > :now AND ")
        if outcome is None:
            values.update({":queued": "queued", ":lease": now + 75})
            condition += "(#phase = :queued OR (#phase = :running AND #lease <= :now))"
            update = "SET #phase = :running, #owner = :owner, #lease = :lease"
        else:
            names.update({"#result": "result", "#finished": "finished"})
            result, finished = outcome
            values.update({":done": "done", ":result": result, ":finished": finished})
            condition += "#phase = :running AND #owner = :owner AND #lease > :now"
            update = "SET #phase = :done, #result = :result, #finished = :finished REMOVE #owner, #lease"
        self.table.meta.client.transact_write_items(TransactItems=[
            {"ConditionCheck": {
                "TableName": self.table.name, "Key": key(job["binding"]),
                "ConditionExpression": "#enabled = :yes AND (attribute_not_exists(#exp) OR #exp > :now)",
                "ExpressionAttributeNames": {"#enabled": "enabled", "#exp": "expires"},
                "ExpressionAttributeValues": {":yes": True, ":now": now},
            }},
            {"Update": {
                "TableName": self.table.name, "Key": key(job["sk"]),
                "ConditionExpression": condition, "UpdateExpression": update,
                "ExpressionAttributeNames": names, "ExpressionAttributeValues": values,
            }},
        ])

    def cleanup(self, item):
        self.table.delete_item(
            Key=key(item["sk"]), ConditionExpression="#job = :job AND #binding = :binding",
            ExpressionAttributeNames={"#job": "job", "#binding": "binding"},
            ExpressionAttributeValues={":job": item["job"], ":binding": item["binding"]},
        )

    def process(self, item):
        if item.get("pk") != PARTITION or not epoch(item.get("expires")):
            return "skipped"
        match = re.fullmatch(r"Q#[0-9]+#([a-f0-9]{64})", str(item.get("sk")))
        if not match or item.get("job") != "J#" + match[1]:
            return "skipped"
        binding = item.get("binding")
        if not isinstance(binding, str) or not re.fullmatch(r"B#[a-f0-9]{64}", binding):
            return "skipped"
        job = self.get(item["job"])
        if job.get("pk") != PARTITION or job.get("binding") != binding or job.get("sk") != item["job"]:
            return "skipped"
        phase = job.get("phase")
        if phase in ("done", "expired"):
            self.cleanup(item)
            return "cleaned"
        if phase not in ("queued", "running") or not all(epoch(job.get(k)) for k in ("deadline", "expires")):
            return "skipped"
        now = int(self.clock())
        end = min(job["deadline"], job["expires"])
        if end <= now:
            self.table.update_item(
                Key=key(job["sk"]),
                ConditionExpression=("#binding = :binding AND (#deadline <= :now OR #exp <= :now) "
                                     "AND #phase IN (:queued, :running)"),
                UpdateExpression="SET #phase = :expired REMOVE #owner, #lease",
                ExpressionAttributeNames={"#phase": "phase", "#exp": "expires", "#deadline": "deadline",
                                          "#binding": "binding", "#owner": "owner", "#lease": "lease"},
                ExpressionAttributeValues={":binding": binding, ":now": now, ":queued": "queued",
                                           ":running": "running", ":expired": "expired"},
            )
            self.cleanup(item)
            return "expired"
        if phase == "running" and (not epoch(job.get("lease")) or job["lease"] > now):
            return "skipped"
        product, task = job.get("product"), job.get("task")
        if product not in ("codex", "chatgpt") or task not in ("progress", "pending"):
            return "skipped"
        if item["expires"] <= now or not self.active(binding):
            return "skipped"
        owner = secrets.token_hex(16)
        now = int(self.clock())
        self.transition(job, owner, now)
        # Una reserva perdida solo admite repetir esta consulta de lectura, nunca una escritura externa.
        end = int(min(end, item["expires"], now + 75))
        remaining = end - int(self.clock())
        if remaining <= 0:
            return "skipped"
        raw = self.reader(self.config, product, task, min(45, remaining))
        if not self.active(binding):
            return "skipped"
        now = int(self.clock())
        if now + 1 >= end:
            return "skipped"
        self.transition(job, owner, now, validated_result(raw, product, task, now))
        self.cleanup(item)
        return "done"

    def poll(self, stop_at=None):
        self.heartbeat()
        # Una página por ciclo, aunque las primeras filas pertenezcan a vínculos revocados.
        start = {"ExclusiveStartKey": self.cursor} if self.cursor else {}
        rows = self.table.query(
            KeyConditionExpression="#pk = :pk AND begins_with(#sk, :prefix)",
            ProjectionExpression="#pk, #sk, #job, #binding, #exp",
            ExpressionAttributeNames={"#pk": "pk", "#sk": "sk", "#job": "job",
                                      "#binding": "binding", "#exp": "expires"},
            ExpressionAttributeValues={":pk": PARTITION, ":prefix": "Q#"},
            ScanIndexForward=True, ConsistentRead=True, Limit=10, **start,
        )
        self.counts["polls"] += 1
        for item in rows.get("Items", []):
            if stop_at is not None and time.monotonic() >= stop_at:
                return
            self.heartbeat()
            try:
                outcome = self.process(item)
            except Exception as error:
                if not conflict(error):
                    raise
                outcome = "skipped"
            self.counts[outcome] += 1
        # Solo se avanza tras consumir la página. Al agotar la cola, volver al inicio.
        self.cursor = rows.get("LastEvaluatedKey") or None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--config", required=True, help="Configuración privada JSON")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--once", action="store_true", help="Consulta una sola página")
    group.add_argument("--seconds", type=int, default=1200, help="Ventana de sondeo de 1 a 3000 segundos")
    args = parser.parse_args(argv)
    if not 1 <= args.seconds <= 3000:
        parser.error("Duración fuera del intervalo permitido")
    worker = None
    try:
        config = load_config(args.config)
        worker = Worker(connect(config), config)
        stop_at = time.monotonic() + args.seconds
        while time.monotonic() < stop_at:
            worker.poll(stop_at)
            if args.once:
                break
            time.sleep(max(0, min(config["interval"], stop_at - time.monotonic())))
    except KeyboardInterrupt:
        pass
    except Exception:
        # Las excepciones de servicios, rutas y procesos pueden contener información privada.
        if worker is None:
            print(json.dumps({"errors": 1}))
            return 1
        worker.counts["errors"] += 1
    if worker is not None:
        print(json.dumps(worker.counts))
        return int(worker.counts["errors"] > 0)
    return 0


if __name__ == "__main__":
    sys.exit(main())
