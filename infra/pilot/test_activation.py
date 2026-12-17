import copy
import unittest
from unittest.mock import patch

from activate import Stop, activate, check_changes


class Activation(unittest.TestCase):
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

    @patch("activate.print")
    @patch("activate.attach")
    @patch("activate.load", return_value={})
    @patch("activate.check_stack")
    @patch("activate.execute")
    def test_approval_only_for_development(self, execute, check_stack, load, attach, log):
        activate("private")
        self.assertEqual([c.args[0] for c in execute.call_args_list],
                         ["prepare", "create", "build", "enable", "simulate"])
        attach.assert_called_once()
