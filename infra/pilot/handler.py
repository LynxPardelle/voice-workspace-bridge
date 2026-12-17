"""Read-only development skill. Lambda invocation is restricted to one Alexa skill."""
import hashlib
import json
import os
import re
import secrets
import time
from datetime import datetime
from decimal import Decimal

import boto3
from botocore.exceptions import ClientError

PK = "HOST#pilot"
HELP = ("Di estado del puente, estado de código para comprobar Codex, "
        "estado de consulta para comprobar Chat G P T, o cómo va la tarea y su número.")
DENIED = "No puedo verificar esta solicitud."
RESULTS = {
    "codex_verified": "La laptop confirmó los dos turnos del hilo de prueba de Codex.",
    "chatgpt_idle": "En la última lectura de Desktop, el chat de prueba estaba libre.",
    "chatgpt_active": "En la última lectura de Desktop, el chat de prueba estaba ocupado.",
    "chatgpt_stale": "La lectura de Desktop tiene más de quince minutos. Falta actualizarla.",
    "has_pending": "Hay pendientes en la bandeja local de ese destino.",
    "none_pending": "La bandeja local de ese destino está vacía.",
    "unavailable": "La laptop no pudo comprobar ese estado.",
}


def say(message, listen=False, reprompt=HELP):
    response = {"outputSpeech": {"type": "PlainText", "text": message}, "shouldEndSession": not listen}
    if listen:
        response["reprompt"] = {"outputSpeech": {"type": "PlainText", "text": reprompt}}
    return {"version": "1.0", "response": response}


def digest(*values):
    return hashlib.sha256(json.dumps(values, separators=(",", ":")).encode()).hexdigest()


def key(sk):
    return {"pk": PK, "sk": sk}


def get(table, sk):
    return table.get_item(Key=key(sk), ConsistentRead=True).get("Item", {})


def identity(event, skill, now):
    req = event["request"]
    sys = event["context"]["System"]
    session = event["session"]
    user, device = sys["user"]["userId"], sys["device"]["deviceId"]
    stamp = datetime.fromisoformat(req["timestamp"])
    if (stamp.tzinfo is None or abs(stamp.timestamp() - now) > 150 or
            req["locale"] != "es-MX" or
            not all(isinstance(v, str) and 0 < len(v) <= 512 for v in
                    (skill, user, device, req["requestId"])) or
            sys["application"]["applicationId"] != skill or
            session["application"]["applicationId"] != skill or session["user"]["userId"] != user):
        raise ValueError()
    return "B#" + digest(skill, user, device)


def pair(table, binding, now):
    # A spoken challenge only proposes a link. A separate administrator must confirm.
    code = str(100000 + secrets.randbelow(900000))
    table.put_item(Item={**key("C#" + digest(code)), "binding": binding, "expires": now + 300},
                   ConditionExpression="attribute_not_exists(pk)")
    return say("Dispositivo sin vincular. Tu código temporal es " + ", ".join(code) +
               ". Confírmalo en la laptop en los próximos cinco minutos.")


def parse(intent):
    name = intent["name"]
    if name in ("CodexIntent", "ChatIntent"):
        return ("codex" if name == "CodexIntent" else "chatgpt", "progress")
    if name != "SubmitIntent":
        return None
    slots = intent["slots"]
    def slot(k):
        return " ".join(slots[k]["value"].casefold().split())
    product = {("codex", "código"): "codex", ("codex", "codigo"): "codex",
               ("chat g p t", "consulta"): "chatgpt", ("chatgpt", "consulta"): "chatgpt"}.get(
                   (slot("Product"), slot("Target")))
    task = {"resume el avance": "progress", "resume los pendientes": "pending"}.get(slot("Task"))
    return (product, task) if product and task else None


def enqueue(table, binding, request_id, product, task, now):
    token = digest(request_id)
    job = "J#" + token
    old = get(table, job)
    if not old:
        counter = table.update_item(Key=key("N#" + binding), UpdateExpression="ADD serialNo :one",
                                    ExpressionAttributeValues={":one": 1}, ReturnValues="UPDATED_NEW")
        number = int(counter["Attributes"]["serialNo"])
        if number > 999999:
            return say("Se agotaron los números de tarea.")
        expires = now + 86400
        base = {"binding": binding, "expires": expires}
        rows = [
            {**key(job), **base, "product": product, "task": task, "number": number,
             "phase": "queued", "deadline": now + 900},
            {**key("S#" + binding + "#" + str(number)), **base, "job": job},
            {**key(f"Q#{now:013d}#{token}"), **base, "job": job},
        ]
        try:
            table.meta.client.transact_write_items(TransactItems=[
                {"ConditionCheck": {"TableName": table.name, "Key": key(binding),
                                    "ConditionExpression": "enabled = :yes",
                                    "ExpressionAttributeValues": {":yes": True}}},
                *[{"Put": {"TableName": table.name, "Item": row,
                           "ConditionExpression": "attribute_not_exists(pk)"}} for row in rows],
            ])
        except ClientError:
            # A concurrent duplicate may have won. Only the committed record can be acknowledged.
            if not get(table, job):
                raise
        old = get(table, job)
    if ((old.get("binding"), old.get("product"), old.get("task")) != (binding, product, task)
            or old.get("expires", 0) <= now):
        return say(DENIED)
    number = int(old["number"])
    prompt = f"Pregunta cómo va la tarea {number}."
    return say(f"Recibí la tarea {number}. {prompt}", True, prompt)


def online(table, now):
    seen = get(table, "HEALTH").get("seen", 0)
    return 0 <= now - seen <= 90


def lookup(table, binding, number, now):
    missing = say("No hay una tarea vigente con ese número en este dispositivo.")
    if not re.fullmatch("[1-9][0-9]{0,5}", number):
        return missing
    mapping = get(table, "S#" + binding + "#" + number)
    if mapping.get("expires", 0) <= now or mapping.get("binding") != binding:
        return missing
    job = get(table, mapping["job"])
    if job.get("expires", 0) <= now or job.get("binding") != binding or job.get("number") != int(number):
        return missing
    if job["phase"] == "done":
        result = job.get("result")
        if result in ("chatgpt_idle", "chatgpt_active"):
            observed = job.get("finished")
            if (type(observed) not in (int, Decimal) or not 0 < observed <= now or
                    int(observed) != observed or job.get("product") != "chatgpt"):
                result = "unavailable"
            elif now - observed > 900:
                result = "chatgpt_stale"
        if result == "codex_verified" and job.get("product") != "codex":
            result = "unavailable"
        return say(RESULTS.get(result, RESULTS["unavailable"]))
    if job["deadline"] <= now or job["phase"] == "expired":
        return say("La tarea venció.")
    if not online(table, now):
        return say("La laptop no ha enviado una señal reciente. La consulta sigue pendiente. "
                   f"Más tarde abre puente de trabajo y pregunta cómo va la tarea {number}.")
    prompt = f"Pregunta cómo va la tarea {number}."
    return say(f"La tarea {number} sigue en curso. Espera unos segundos y vuelve a preguntar.", True, prompt)


def dispatch(event, table, skill, now):
    req = event["request"]
    if req.get("type") == "SessionEndedRequest":
        return {"version": "1.0", "response": {}}
    binding = identity(event, skill, now)
    kind = req["type"]
    intent = req["intent"] if kind == "IntentRequest" else {}
    name = intent.get("name")
    if name in ("AMAZON.StopIntent", "AMAZON.CancelIntent"):
        return say("Hasta luego.")
    active = get(table, binding)
    if active.get("enabled") is not True or active.get("expires", now + 1) <= now:
        return pair(table, binding, now) if kind == "LaunchRequest" and not active else say(DENIED)
    if kind == "LaunchRequest" or name in ("AMAZON.HelpIntent", "AMAZON.FallbackIntent"):
        return say(HELP, True)
    if name == "HealthIntent":
        return say("La laptop envió una señal hace menos de dos minutos." if online(table, now)
                   else "El puente está disponible, pero falta una señal reciente de la laptop.")
    if name == "StatusIntent":
        number = intent.get("slots", {}).get("Number", {}).get("value")
        if not isinstance(number, str) or not re.fullmatch("[1-9][0-9]{0,5}", number):
            return say("Dime cómo va la tarea y el número que recibiste.", True)
        return lookup(table, binding, number, now)
    try:
        command = parse(intent)
    except (KeyError, AttributeError, TypeError):
        command = None
    if not command:
        return say(HELP, True)
    return enqueue(table, binding, req["requestId"], *command, now)


def handler(event, context):
    try:
        table = boto3.resource("dynamodb").Table(os.environ["TABLE"])
        return dispatch(event, table, os.environ["SKILL"], int(time.time()))
    except (KeyError, ValueError, TypeError, AttributeError):
        return say(DENIED)
    except Exception:
        # No event, transcript, identity, request or SDK exception belongs in logs.
        print("pilot_request_failed")
        return say("No pude confirmar la operación. Consulta el estado antes de repetirla.")
