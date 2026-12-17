"""Registro y prueba de una skill de desarrollo de Alexa. Requiere ASK CLI 2."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "infra" / "skill"
LOCALE = "es-MX"
NAME = "Puente de trabajo"
STAGE = ("--stage", "development")
AUTH_FAILURE = "ASK no pudo autorizar la operación. Revisa la sesión y los permisos del perfil."
SKILL_ID = r"amzn1\.ask\.skill\.[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
COMMANDS = {
    "get-vendor-list", "list-skills-for-vendor", "create-skill-for-vendor", "get-skill-manifest",
    "get-skill-status", "set-interaction-model", "get-interaction-model",
    "simulate-skill", "get-skill-simulation", "set-skill-enablement",
}


class Stop(Exception):
    """Only fixed, public-safe messages may be displayed."""


def require(ok, message="Respuesta inesperada. Revisa la instalación privada."):
    if not ok:
        raise Stop(message)


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def validate(config):
    region, arn = config["region"], config["lambdaArn"]
    require(re.fullmatch(r"[a-z]{2}-[a-z]+-[0-9]", region), "Región inválida.")
    require(re.fullmatch(r"arn:aws:lambda:" + re.escape(region) +
                         r":[0-9]{12}:function:[A-Za-z0-9_-]{1,64}(:[A-Za-z0-9_-]+)?", arn),
            "Revisa la función y su región.")
    require(re.fullmatch(r"[A-Za-z0-9_.-]{3,255}", config["table"]), "Tabla inválida.")
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", config.get("askProfile", "vwb")),
            "Perfil inválido.")
    path = Path(config["askPath"])
    require(path.is_absolute() and path.name.lower() in ("ask.cmd", "ask") and path.is_file()
            and not re.search(r'[^\w .:~/\\-]', str(path)), "Usa la ruta absoluta del ejecutable ASK de confianza.")
    if config.get("skillId") is not None:
        require(re.fullmatch(SKILL_ID, config["skillId"]), "Identificador de skill inválido.")


def templates(arn):
    manifest = load(SOURCE / "skill.json")
    model = load(SOURCE / "interactionModels" / "custom" / "es-MX.json")
    skill = manifest["manifest"]
    info = skill["publishingInformation"]
    require(skill["manifestVersion"] == "1.0" and list(info["locales"]) == [LOCALE]
            and info["locales"][LOCALE]["name"] == NAME
            and info["distributionCountries"] == ["MX"] and info["isAvailableWorldwide"] is False
            and set(skill) == {"manifestVersion", "publishingInformation", "apis"}
            and skill["apis"] == {"custom": {"endpoint": {"uri": "__LAMBDA_ARN__"}, "interfaces": []}},
            "Plantilla de skill incompatible.")
    require(model["interactionModel"]["languageModel"]["invocationName"] == NAME.lower(),
            "Nombre de invocación incompatible.")
    skill["apis"]["custom"]["endpoint"]["uri"] = arn
    return manifest, model


def ask_failure(result):
    # Match fixed CLI/SDK errors in memory only. Never echo the raw output.
    message = (result.stderr or b"").lower() + b"\n" + (result.stdout or b"").lower()
    if b"required parameter vendorid was null or undefined" in message:
        return Stop("Falta vendorId en el perfil de ASK. Comprueba la asociación con Amazon Developer.")
    if b"can't resolve profile" in message or b"app config for ask-cli does not exist" in message:
        return Stop("Falta configurar el perfil de ASK.")
    if (re.search(rb'"statuscode"\s*:\s*(401|403)\b', message)
            or any(code in message for code in (b"invalid_grant", b"invalid_token", b"unauthorized",
                                                b"forbidden", b"refresh lwa tokens failed", b"access denied",
                                                b"auth token is invalid"))):
        return Stop(AUTH_FAILURE)
    return Stop("ASK falló. Revisa el estado de la operación antes de continuar.")


def invoke(config, directory, command, *args):
    # Windows can delegate .cmd execution to its command processor. Allow only
    # fixed options, simple identifiers and relative file descriptors here.
    require(command in COMMANDS and all(re.fullmatch(r"[a-zA-Z0-9_.: +/=-]+", x) for x in args))
    result = subprocess.run([config["askPath"], "smapi", command, *args,
                             "--profile", config.get("askProfile", "vwb"), "--full-response"],
                            cwd=directory, shell=False, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=35)
    if result.returncode:
        raise ask_failure(result)
    response = json.loads(result.stdout)
    require(response["statusCode"] not in (401, 403), AUTH_FAILURE)
    require(200 <= response["statusCode"] < 300)
    body = response.get("body") or {}
    if isinstance(body, str):
        body = json.loads(body)
    require(isinstance(body, dict))
    return body, {k.lower(): v for k, v in response.get("headers", {}).items()}


def save_private(path, config, original):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as out:
        temporary = Path(out.name)
        json.dump(config, out, ensure_ascii=False, indent=2)
        out.flush()
        os.fsync(out.fileno())
    try:
        require(path.read_bytes() == original, "La configuración cambió durante el registro.")
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def diagnose(ask):
    # Login with Amazon can succeed before any developer account is available.
    body, _ = ask("get-vendor-list")
    vendors = body.get("vendors")
    require(isinstance(vendors, list))
    require(vendors, "Sesión de Amazon válida. Falta completar el registro de Amazon Developer "
                     "o recibir acceso a una cuenta de desarrollador.")
    # Only the configured profile may select a vendor, even with multiple accounts.
    try:
        catalog, _ = ask("list-skills-for-vendor", "--max-results", "1")
    except Stop as error:
        if str(error).startswith("Falta vendorId"):
            raise Stop("Cuenta de desarrollador disponible. Vuelve a configurar el perfil de ASK "
                       "para asociarlo a la cuenta correcta.") from None
        raise
    require(isinstance(catalog.get("skills"), list))
    return "Sesión de Amazon y acceso de lectura al catálogo de skills verificados."


def check_name(ask):
    options = ()
    for _ in range(100):
        body, _ = ask("list-skills-for-vendor", "--max-results", "50", *options)
        require(isinstance(body["skills"], list))
        for entry in body["skills"]:
            names = entry["nameByLocale"]
            require(isinstance(names, dict) and names)
            require(all(" ".join(value.casefold().split()) != NAME.casefold() for value in names.values()),
                    "Ya existe una skill con ese nombre. Verifica su identidad sin sobrescribirla.")
        if not body.get("nextToken"):
            require(body.get("isTruncated") is not True)
            return
        require(re.fullmatch(r"[a-zA-Z0-9_+/=-]+", body["nextToken"])
                and not body["nextToken"].startswith("-"))
        options = ("--next-token", body["nextToken"])
    raise Stop("Catálogo incompleto. Creación bloqueada.")


def create(ask, path, config, original):
    # Never retry on a lost response. The private reservation survives a crash.
    pending = path.with_name(path.name + ".create-pending")
    require(not pending.exists(), "Registro incierto. Comprueba el portal y recupera el ID antes de continuar.")
    check_name(ask)
    with pending.open("x", encoding="ascii") as out:
        out.write("pending\n")
        out.flush()
        os.fsync(out.fileno())
    try:
        require(path.read_bytes() == original)
        body, _ = ask("create-skill-for-vendor", "--manifest", "file:skill.json")
        skill_id = body["skillId"]
        require(re.fullmatch(SKILL_ID, skill_id))
        save_private(path, {**config, "skillId": skill_id}, original)
        config["skillId"] = skill_id
        pending.unlink()
    except Exception:
        raise Stop("Registro incierto. No repitas el envío. Verifica en el portal y guarda el ID correcto.") from None


def wait_for_manifest(ask, binding, attempts):
    # HTTP 202 confirms acceptance only. The ID is already saved for safe resumption.
    for i in range(attempts):
        if i:
            time.sleep(3)
        body, _ = ask("get-skill-status", *binding)
        state = body.get("manifest", {}).get("lastUpdateRequest", {}).get("status")
        if state == "SUCCEEDED":
            return
        require(state != "FAILED", "Amazon rechazó el manifiesto. Revisa la consola de desarrollo.")
        require(state in (None, "IN_PROGRESS"))
    raise Stop("Manifiesto sin confirmar. Reanuda create con la misma configuración privada.")


def status(ask, binding):
    body, _ = ask("get-skill-status", *binding)
    require("interactionModel" in body or "manifest" in body)
    model = body.get("interactionModel", {}).get(LOCALE, {})
    value = model.get("lastUpdateRequest", {}).get("status")
    require(not model or value in ("IN_PROGRESS", "SUCCEEDED", "FAILED"))
    return value or "NO_MODEL"


def build(ask, binding, model, attempts):
    opts = (*binding, *STAGE, "--locale", LOCALE)
    state = status(ask, binding)
    # If another build is running, only observe it. Never overwrite a differing model.
    if state == "NO_MODEL":
        ask("set-interaction-model", *opts, "--interaction-model", "file:model.json")
    elif state == "FAILED":
        raise Stop("El modelo anterior falló. Revisa la consola antes de reemplazarlo.")
    for i in range(attempts):
        if i:
            time.sleep(3)
        state = status(ask, binding)
        if state == "FAILED":
            raise Stop("Amazon rechazó el modelo. Revisa la consola de desarrollo.")
        if state == "SUCCEEDED":
            actual, _ = ask("get-interaction-model", *opts)
            require(actual["interactionModel"]["languageModel"] == model["interactionModel"]["languageModel"],
                    "Modelo remoto diferente. Se conservó sin sobrescribir.")
            return "Modelo de desarrollo verificado."
    raise Stop("Compilación sin confirmar. Consulta status antes de volver a intentarlo.")


def verify_launch(result, skill_id, endpoint):
    failure = "La simulación no confirmó la apertura de la skill de desarrollo."
    require(isinstance(result, dict) and not result.get("error"), failure)
    invocations = result.get("skillExecutionInfo", {}).get("invocations")
    require(isinstance(invocations, list) and len(invocations) == 1, failure)
    invocation = invocations[0]
    source = invocation.get("invocationRequest", {})
    event = source.get("body", {})
    request = event.get("request", {})
    require(request.get("type") == "LaunchRequest" and request.get("locale") == LOCALE, failure)
    require(source.get("endpoint", endpoint) == endpoint, failure)
    require(event.get("session", {}).get("application", {}).get("applicationId") == skill_id, failure)
    speech = invocation.get("invocationResponse", {}).get("body", {}).get("response", {}).get("outputSpeech", {})
    # An unrelated Alexa utterance or a denial from the handler is not a successful launch.
    text = speech.get("text")
    require(speech.get("type") == "PlainText" and isinstance(text, str)
            and text.startswith(("Dispositivo sin vincular. Tu código temporal es ", "Di estado del puente,")),
            failure)


def simulate(ask, binding, attempts, endpoint):
    require(status(ask, binding) == "SUCCEEDED", "Primero verifica el modelo de desarrollo.")
    initial, headers = ask("simulate-skill", *binding, *STAGE, "--device-locale", LOCALE,
                           "--input-content", "abre puente de trabajo", "--session-mode", "FORCE_NEW_SESSION")
    location = urlsplit(headers.get("location", "")).path.rstrip("/").split("/")[-1]
    ref = initial.get("id", location)
    require(isinstance(ref, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}", ref))
    require(not location or ref == location, "Referencias de simulación incompatibles.")
    for i in range(attempts):
        if i:
            time.sleep(2)
        body, _ = ask("get-skill-simulation", *binding, *STAGE, "--simulation-id", ref)
        require(body.get("id", ref) == ref, "Referencia de simulación diferente.")
        if body["status"] == "SUCCESSFUL":
            verify_launch(body.get("result"), binding[1], endpoint)
            return "Simulación de apertura completada por Amazon. Falta comprobar el Echo físico."
        require(body["status"] == "IN_PROGRESS", "La simulación falló. Revisa el simulador de desarrollo.")
    raise Stop("La simulación sigue pendiente. Comprueba el resultado en la consola.")


def execute(mode, path, attempts=20):
    path = path.resolve(strict=True)
    require(not path.is_relative_to(ROOT) and path.is_file(), "Guarda la configuración privada fuera del repositorio.")
    require(1 <= attempts <= 40, "Usa de 1 a 40 consultas.")
    original = path.read_bytes()
    config = json.loads(original.decode("utf-8-sig"))
    validate(config)
    manifest, model = templates(config["lambdaArn"])
    if mode == "prepare":
        return "Plantillas y configuración local verificadas. No se contactó a Amazon."
    with tempfile.TemporaryDirectory(dir=path.parent) as work:
        for name, doc in (("skill.json", manifest), ("model.json", model)):
            (Path(work) / name).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")

        def ask(command, *args):
            return invoke(config, work, command, *args)

        if mode == "doctor":
            return diagnose(ask)
        if mode == "create" and not config.get("skillId"):
            create(ask, path, config, original)
        require(config.get("skillId"), "Falta el ID de la skill de desarrollo.")
        binding = ("--skill-id", config["skillId"])
        if mode == "create":
            wait_for_manifest(ask, binding, attempts)
        body, _ = ask("get-skill-manifest", *binding, *STAGE)
        remote = body["manifest"]
        require(remote["publishingInformation"]["locales"][LOCALE]["name"] == NAME
                and remote["apis"]["custom"]["endpoint"]["uri"] == config["lambdaArn"]
                and not remote["apis"]["custom"].get("regions"),
                "Destino de desarrollo diferente. Operación bloqueada.")
        if mode == "create":
            return "Skill de desarrollo identificada y verificada. El ID permanece privado."
        if mode == "status":
            return "Estado del modelo de desarrollo — " + status(ask, binding)
        if mode == "build":
            return build(ask, binding, model, attempts)
        if mode == "enable":
            require(status(ask, binding) == "SUCCEEDED", "Revisa primero el modelo de desarrollo.")
            ask("set-skill-enablement", *binding, *STAGE)
            return "Habilitación de desarrollo solicitada."
        if mode == "simulate":
            return simulate(ask, binding, attempts, config["lambdaArn"])
        raise Stop("Operación desconocida.")


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Stop("Argumentos inválidos. Consulta --help.")


def main():
    parser = Parser(description="Prueba de Alexa es-MX en desarrollo. No publica ni certifica.",
                    add_help=False, allow_abbrev=False)
    parser.add_argument("-h", "--help", action="help", help="Muestra esta ayuda.")
    parser.add_argument("mode", choices=["prepare", "doctor", "create", "build", "status", "enable", "simulate"],
                        help="Valida, diagnostica el acceso, registra, compila, consulta, habilita en desarrollo o simula la apertura.")
    parser.add_argument("--config", type=Path, required=True, help="Archivo JSON privado externo al repositorio.")
    parser.add_argument("--attempts", type=int, default=20, help="Máximo de consultas de espera, de 1 a 40.")
    try:
        args = parser.parse_args()
        print(execute(args.mode, args.config, args.attempts))
        return 0
    except Stop as error:
        print(error, file=sys.stderr)
    except (Exception, KeyboardInterrupt):
        print("Operación sin confirmar. Revisa la configuración y el estado privado antes de continuar.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
