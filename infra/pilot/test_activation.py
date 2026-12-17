import copy
import unittest
from unittest.mock import patch

from activate import Stop, activate, check_changes, check_function, check_permission


class Activation(unittest.TestCase):
    def test_one_exact_skill_grant_required_only_after_linking(self):
        grant = {"Effect": "Allow", "Resource": "demo", "Action": "lambda:InvokeFunction",
                 "Principal": {"Service": "alexa-appkit.amazon.com"},
                 "Condition": {"StringEquals": {"lambda:EventSourceToken": "demo-skill"}}}
        check_permission([], "demo", "local-pilot")
        check_permission([grant], "demo", "demo-skill")
        with self.assertRaises(Stop):
            check_permission([grant], "demo", "local-pilot")
        for changed in ([], [grant, grant], [{**grant, "Resource": "another"}],
                        [{**grant, "Principal": "*"}], [{**grant, "Condition": {}}],
                        [{**grant, "Condition": {"StringLike": {"lambda:EventSourceToken": "*"}}}]):
            with self.assertRaises(Stop):
                check_permission(changed, "demo", "demo-skill")

    @patch("activate.boto3.client")
    def test_runtime_drift_or_any_url_blocks_activation_before_registration(self, make_client):
        class Missing(Exception):
            pass
        client = make_client.return_value
        client.exceptions.ResourceNotFoundException = Missing
        client.get_function_url_config.side_effect = Missing()
        client.get_policy.side_effect = Missing()
        config = {"region": "us-east-1", "lambdaArn": "demo", "table": "sample"}
        env = {"SKILL": "local-pilot", "TABLE": "sample"}
        client.get_function_configuration.return_value = {
            "FunctionArn": "demo", "State": "Active", "LastUpdateStatus": "Successful",
            "Environment": {"Variables": env}}
        check_function(config, "local-pilot")
        with patch.dict(env, TABLE="other"), self.assertRaises(Stop):
            check_function(config, "local-pilot")
        client.get_function_url_config.side_effect = None
        with self.assertRaisesRegex(Stop, "URL"):
            check_function(config, "local-pilot")

    def test_review_only_adds_a_trigger_and_changes_the_function(self):
        plan = {"Changes": [
            {"ResourceChange": {"Action": "Add", "LogicalResourceId": "AlexaOnly",
                                "ResourceType": "AWS::Lambda::Permission"}},
            {"ResourceChange": {"Action": "Modify", "LogicalResourceId": "Ingress",
                                "ResourceType": "AWS::Lambda::Function", "Replacement": "False"}}]}
        check_changes(plan)
        for override in ({"Replacement": "True"}, {"Action": "Remove"}, {"LogicalResourceId": "Unrelated"}):
            bad = copy.deepcopy(plan)
            bad["Changes"][1]["ResourceChange"].update(override)
            with self.assertRaises((Stop, KeyError)):
                check_changes(bad)
        with self.assertRaises(Stop):
            check_changes({**plan, "NextToken": "more"})

    @patch("activate.attach")
    @patch("activate.load", return_value={})
    @patch("activate.check_stack")
    @patch("activate.execute", side_effect=["ready", Stop("no vendor")])
    def test_missing_developer_account_stops_before_creation_or_attachment(self, execute, check_stack, load, attach):
        with self.assertRaisesRegex(Stop, "no vendor"):
            activate("private")
        self.assertEqual([c.args[0] for c in execute.call_args_list], ["prepare", "doctor"])
        attach.assert_not_called()

    @patch("activate.print")
    @patch("activate.attach")
    @patch("activate.load", return_value={})
    @patch("activate.check_stack")
    @patch("activate.execute")
    def test_approval_only_for_development(self, execute, check_stack, load, attach, log):
        activate("private")
        self.assertEqual([c.args[0] for c in execute.call_args_list],
                         ["prepare", "doctor", "create", "build", "enable", "simulate"])
        attach.assert_called_once()
