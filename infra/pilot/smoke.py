"""Exercise the IAM-only pilot with synthetic Alexa events and the local read-only worker."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import secrets
import time

import boto3

from handler import DENIED, RESULTS
from link import confirm, revoke
from worker import Worker, load_config, connect


def require(outcome, operation):
    if not outcome:
        raise RuntimeError(operation)


def exercise(directory):
    config = load_config(directory / "worker.local.json")
    skill = json.loads((directory / "skill.local.json").read_text(encoding="utf-8-sig"))
    require(not skill.get("skillId") and skill["table"] == config["table"], "private_mode")
    region = config["region"]
    client = boto3.client("lambda", region_name=region)
    arn = skill["lambdaArn"]
    installed = client.get_function_configuration(FunctionName=arn)
    env = installed["Environment"]["Variables"]
    require(env["SKILL"] == "local-pilot" and env["TABLE"] == config["table"], "isolation")
    table = boto3.resource("dynamodb", region_name=region).Table(config["table"])
    worker = Worker(connect(config), config)
    app, user = {"applicationId": "local-pilot"}, {"userId": secrets.token_hex(16)}

    def invoke(name=None, rid=None, device="demo-device", number=None):
        event = {"context": {"System": {"application": app, "user": user, "device": {"deviceId": device}}},
                 "session": {"application": app, "user": user},
                 "request": {"type": "IntentRequest" if name else "LaunchRequest",
                             "timestamp": datetime.now(timezone.utc).isoformat(), "locale": "es-MX",
                             "requestId": rid or secrets.token_hex(16),
                             "intent": {"name": name, "slots": {"Number": {"value": number}}}}}
        reply = client.invoke(FunctionName=arn, Payload=json.dumps(event).encode())
        require("FunctionError" not in reply, "invocation")
        response = json.loads(reply["Payload"].read())["response"]
        speech = response["outputSpeech"]["text"]
        if name == "StatusIntent" and "en curso" in speech:
            require(response.get("shouldEndSession") is False and
                    ("tarea " + number) in response["reprompt"]["outputSpeech"]["text"], "reprompt")
        return speech

    require(invoke("HealthIntent") == DENIED, "unlinked")
    code = "".join(re.findall("[0-9]", invoke()))
    require(len(code) == 6, "pair")
    now = int(time.time())
    binding = confirm(table, code, now, expires=now + 3600)
    try:
        worker.poll()
        require("señal hace" in invoke("HealthIntent"), "heartbeat")
        expected = {"CodexIntent": "codex_verified", "ChatIntent": "chatgpt_idle"}
        tasks = {}
        for name, result in expected.items():
            rid = secrets.token_hex(16)
            answer = invoke(name, rid)
            match = re.search(r"tarea ([0-9]+)", answer)
            require(match and answer == invoke(name, rid), "durable_duplicate")
            number = match.group(1)
            require(invoke("StatusIntent", device="other", number=number) == DENIED, "device")
            require("en curso" in invoke("StatusIntent", number=number), "queued")
            tasks[number] = result
        require(len(tasks) == 2, "independent_jobs")
        worker.poll()
        for number, expected_result in tasks.items():
            actual = invoke("StatusIntent", number=number)
            require(actual == RESULTS[expected_result], expected_result)
        worker.poll()
        require(worker.counts["done"] == 2, "exact_count")
    finally:
        revoke(table, binding)
    require(invoke("HealthIntent") == DENIED, "revoked")
    print(json.dumps({"transport": "iam", "voice": "synthetic", "jobs": worker.counts["done"],
                      "codex": "verified_readback", "chatgpt": "desktop_snapshot",
                      "reprompt": "verified", "duplicates": "deduplicated", "otherDevice": "denied", "binding": "revoked"}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", required=True, type=Path)
    try:
        exercise(parser.parse_args().directory)
    except RuntimeError as error:
        raise SystemExit("Prueba no confirmada, etapa " + str(error)[:32]) from None
    except Exception as error:
        code = getattr(error, "response", {}).get("Error", {}).get("Code", type(error).__name__)
        raise SystemExit("Prueba interrumpida, categoría " + code) from None
