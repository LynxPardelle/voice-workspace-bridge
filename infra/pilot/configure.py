"""Materialize the operator's private setup from a verified CloudFormation stack."""
import argparse
import json
import os
from pathlib import Path
import re

import boto3


def describe(region, name):
    cf = boto3.client("cloudformation", region_name=region)
    data = cf.describe_stacks(StackName=name)["Stacks"][0]
    labels = {tag["Key"]: tag["Value"] for tag in data.get("Tags", [])}
    if labels.get("Project") != "VoiceWorkspaceBridge" or labels.get("Stage") != "Development":
        raise ValueError()
    if data["StackStatus"] not in ("CREATE_COMPLETE", "UPDATE_COMPLETE"):
        raise ValueError()
    return {item["OutputKey"]: item["OutputValue"] for item in data["Outputs"]}


def write_once(path, data):
    if path.exists():
        saved = json.loads(path.read_text(encoding="utf-8-sig"))
        if not all(saved.get(k) == v for k, v in data.items()):
            raise ValueError()
        return
    with path.open("x", encoding="utf-8") as out:
        json.dump(data, out, indent=2, ensure_ascii=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--region", default="us-east-1")
    parser.add_argument("--stack", default="voice-workspace-bridge-pilot")
    parser.add_argument("--ask", required=True, type=Path)
    parser.add_argument("--probe", required=True)
    parser.add_argument("--host", required=True)
    parser.add_argument("--device", required=True)
    parser.add_argument("--target", required=True)
    options = parser.parse_args()
    home = Path(os.environ["VWB_HOME"]).resolve(strict=True)
    if (home.is_relative_to(Path(__file__).resolve().parents[2]) or not (home / "state.sqlite").is_file()
            or not options.ask.is_file() or not re.fullmatch("[a-zA-Z0-9_-]{1,96}", options.probe)):
        raise ValueError()
    outputs = describe(options.region, options.stack)
    directory = home / "pilot"
    directory.mkdir(mode=0o700, exist_ok=True)
    common = {"region": options.region, "table": outputs["Table"]}
    write_once(directory / "worker.local.json", {
        **common, "roleArn": outputs["Worker"], "home": str(home), "host": options.host,
        "device": options.device, "target": options.target, "probeRequest": options.probe, "interval": 10})
    write_once(directory / "skill.local.json", {
        **common, "lambdaArn": outputs["Function"], "askPath": str(options.ask.resolve()),
        "askProfile": "vwb", "stack": options.stack})
    print("Configuración privada verificada.")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Verifica la pila, la instalación local y las rutas. No se reemplazaron archivos.")
