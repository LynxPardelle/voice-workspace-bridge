"""CloudFormation for one private read-only pilot. No bucket, public URL or permanent keys."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REF = lambda logical: {"Ref": logical}
ARN = lambda logical: {"Fn::GetAtt": [logical, "Arn"]}


def resource(kind, **properties):
    return {"Type": "AWS::" + kind, "Properties": properties}


def permission(actions, attrs=None):
    conditions = {"dynamodb:LeadingKeys": ["HOST#pilot"]}
    if attrs:
        conditions["dynamodb:Attributes"] = attrs.split()
    return {"Effect": "Allow", "Action": ["dynamodb:" + a for a in actions.split()],
            "Resource": ARN("Records"), "Condition": {"ForAllValues:StringEquals": conditions}}


def role(principal, statements):
    return resource("IAM::Role", MaxSessionDuration=3600,
                    AssumeRolePolicyDocument={"Version": "2012-10-17", "Statement": [
                        {"Effect": "Allow", "Action": "sts:AssumeRole", "Principal": principal}]},
                    Policies=[{"PolicyName": "PilotData", "PolicyDocument": {
                        "Version": "2012-10-17", "Statement": statements}}])


def template():
    # The private IAM-only diagnostic sentinel is never an Alexa trigger.
    resources = {
        "Records": resource(
            "DynamoDB::Table", BillingMode="PAY_PER_REQUEST",
            OnDemandThroughput={"MaxReadRequestUnits": 20, "MaxWriteRequestUnits": 20},
            AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k in ("pk", "sk")],
            KeySchema=[{"AttributeName": k, "KeyType": t} for k, t in (("pk", "HASH"), ("sk", "RANGE"))],
            TimeToLiveSpecification={"AttributeName": "expires", "Enabled": True}),
        "PilotLogs": resource("Logs::LogGroup", RetentionInDays=7),
        "IngressRole": role({"Service": "lambda.amazonaws.com"}, [
            permission("GetItem UpdateItem ConditionCheckItem PutItem"),
            {"Effect": "Allow", "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
             "Resource": ARN("PilotLogs")}]),
        "HostRole": role({"AWS": REF("OperatorArn")}, [
            permission("GetItem Query ConditionCheckItem"),
            permission("PutItem", "pk sk seen expires"),
            permission("UpdateItem", "pk sk phase binding product task expires deadline lease owner result finished"),
            permission("DeleteItem", "pk sk job binding"),
        ]),
        "Ingress": resource(
            "Lambda::Function", Handler="index.handler", Runtime="python3.13", Timeout=7, MemorySize=256,
            Role=ARN("IngressRole"), Environment={"Variables": {"TABLE": REF("Records"), "SKILL": REF("SkillId")}},
            LoggingConfig={"LogGroup": REF("PilotLogs")},
            Code={"ZipFile": (ROOT / "handler.py").read_text(encoding="utf8")}),
        "AlexaOnly": {"Condition": "Linked", **resource(
            "Lambda::Permission", Action="lambda:InvokeFunction", FunctionName=REF("Ingress"),
            Principal="alexa-appkit.amazon.com", EventSourceToken=REF("SkillId"))},
    }
    return {
        "AWSTemplateFormatVersion": "2010-09-09",
        "Description": "Voice Workspace Bridge - isolated read-only development pilot",
        "Parameters": {
            "OperatorArn": {"Type": "String", "AllowedPattern": "arn:aws:iam::[0-9]{12}:(user|role)/[a-zA-Z0-9+=,.@_/-]+"},
            "SkillId": {"Type": "String", "Default": "local-pilot",
                        "AllowedPattern": "local-pilot|amzn1[.]ask[.]skill[.][0-9a-fA-F-]{36}"},
        },
        "Conditions": {"Linked": {"Fn::Not": [{"Fn::Equals": [REF("SkillId"), "local-pilot"]}]}},
        "Resources": resources,
        "Outputs": {"Table": {"Value": REF("Records")}, "Worker": {"Value": ARN("HostRole")},
                    "Function": {"Value": ARN("Ingress")}},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    Path(args.output).write_text(json.dumps(template(), indent=2), encoding="utf8")
