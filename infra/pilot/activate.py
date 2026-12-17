"""One development skill and one verified CloudFormation stack. No public certification."""
import argparse
import json
import secrets
from pathlib import Path

import boto3

from configure import describe
from skill import Stop, execute, load, require, validate
from stack import template


def check_changes(plan):
    require(not plan.get("NextToken"))
    changes = plan["Changes"]
    allowed = {("Add", "AlexaOnly", "AWS::Lambda::Permission"),
               ("Modify", "Ingress", "AWS::Lambda::Function")}
    require(len(changes) == len(allowed))
    for row in changes:
        change = row["ResourceChange"]
        require(change.get("Replacement", "False") == "False")
        allowed.remove((change["Action"], change["LogicalResourceId"], change["ResourceType"]))
    require(not allowed)


def check_stack(config):
    validate(config)
    region, stack = config["region"], config["stack"]
    outputs = describe(region, stack)
    require(outputs["Function"] == config["lambdaArn"] and outputs["Table"] == config["table"])
    cf = boto3.client("cloudformation", region_name=region)
    deployed = cf.get_template(StackName=stack, TemplateStage="Original")["TemplateBody"]
    if isinstance(deployed, str):
        deployed = json.loads(deployed)
    require(deployed == template(), "La plantilla cambió. Revisa las diferencias antes de activar.")
    stack_data = cf.describe_stacks(StackName=stack)["Stacks"][0]
    params = {p["ParameterKey"]: p["ParameterValue"] for p in stack_data["Parameters"]}
    require(params["SkillId"] in ("local-pilot", config.get("skillId")),
            "La pila ya está vinculada a otra skill.")
    return cf, stack_data["StackId"], params["SkillId"]


def attach(config):
    cf, stack, previous = check_stack(config)
    skill = config["skillId"]
    if previous == skill:
        return
    request = cf.create_change_set(
        StackName=stack, ChangeSetName="link-" + secrets.token_hex(8),
        ChangeSetType="UPDATE", UsePreviousTemplate=True, Capabilities=["CAPABILITY_IAM"],
        Parameters=[{"ParameterKey": "OperatorArn", "UsePreviousValue": True},
                    {"ParameterKey": "SkillId", "ParameterValue": skill}])
    change = request["Id"]
    cf.get_waiter("change_set_create_complete").wait(ChangeSetName=change, WaiterConfig={"Delay": 3, "MaxAttempts": 40})
    plan = cf.describe_change_set(ChangeSetName=change)
    require(plan["StackId"] == stack and plan["ExecutionStatus"] == "AVAILABLE")
    check_changes(plan)
    cf.execute_change_set(ChangeSetName=change)
    cf.get_waiter("stack_update_complete").wait(StackName=stack, WaiterConfig={"Delay": 5, "MaxAttempts": 90})
    require(check_stack(config)[2] == skill)


def activate(config_file):
    execute("prepare", config_file)
    check_stack(load(config_file))
    print(execute("create", config_file))
    attach(load(config_file))
    for action in ("build", "enable", "simulate"):
        print(execute(action, config_file, attempts=40))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--preflight", action="store_true")
    args = parser.parse_args()
    try:
        if args.preflight:
            execute("prepare", args.config)
            check_stack(load(args.config))
            print("Pila y plantillas verificadas. Sin escrituras.")
        else:
            activate(args.config)
    except Stop as error:
        raise SystemExit(str(error)) from None
    except Exception:
        raise SystemExit("Activación sin confirmar. Revisa la pila y el portal antes de continuar.") from None
