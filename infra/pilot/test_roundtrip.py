"""Offline tests with an emulated DynamoDB and a deterministic reader."""
from datetime import datetime, timezone
import re
import unittest

import boto3
from moto import mock_aws

from handler import dispatch, digest, get, DENIED, RESULTS
from link import confirm, revoke
from worker import Worker
from stack import template


def request(now, name=None, device="device-a", rid="one", number="1"):
    app, account = {"applicationId": "local-pilot"}, {"userId": "synthetic"}
    return {"context": {"System": {"application": app, "user": account, "device": {"deviceId": device}}},
            "session": {"application": app, "user": account}, "request": {
                "type": "IntentRequest" if name else "LaunchRequest",
                "intent": {"name": name, "slots": {"Number": {"value": number}}},
                "timestamp": datetime.fromtimestamp(now, timezone.utc).isoformat(),
                "requestId": rid, "locale": "es-MX"}}


@mock_aws
class Pilot(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        self.table = boto3.resource("dynamodb", region_name="us-east-1").create_table(
            TableName="test-pilot", KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"},
                                               {"AttributeName": "sk", "KeyType": "RANGE"}],
            AttributeDefinitions=[{"AttributeName": x, "AttributeType": "S"} for x in ["pk", "sk"]],
            BillingMode="PAY_PER_REQUEST")
        self.reads = []

    def speak(self, *args, **kwargs):
        result = dispatch(request(self.now, *args, **kwargs), self.table, "local-pilot", self.now)
        return result["response"]["outputSpeech"]["text"]

    def pair(self, device="device-a"):
        code = "".join(re.findall("[0-9]", self.speak(device=device)))
        binding = confirm(self.table, code, self.now)
        with self.assertRaises(ValueError):
            confirm(self.table, code, self.now)
        return binding

    def poll(self):
        def reader(config, product, task, timeout):
            self.reads.append((product, task))
            if product == "codex":
                return "codex_verified"
            return {"status": "chatgpt_idle", "observedAt": self.now - 899}
        Worker(self.table, {}, clock=lambda: self.now, reader=reader).poll()

    def test_device_isolation_duplicate_and_remote_result(self):
        self.pair()
        self.pair("device-b")
        one = self.speak("CodexIntent")
        self.assertIn("tarea 1", one)
        self.assertEqual(self.speak("CodexIntent"), one)
        self.assertEqual(self.speak("ChatIntent"), DENIED)
        self.assertEqual(self.speak("CodexIntent", device="device-b"), DENIED)
        self.assertIn("No hay", self.speak("StatusIntent", device="device-b"))
        self.assertIn("pendiente", self.speak("StatusIntent"))
        self.assertIn("tarea 1", self.speak("ChatIntent", device="device-b", rid="two"))
        self.poll()
        self.poll()
        self.assertEqual(len(self.reads), 2)
        self.assertEqual(self.speak("StatusIntent"), RESULTS["codex_verified"])
        self.assertEqual(self.speak("StatusIntent", device="device-b"), RESULTS["chatgpt_idle"])
        self.assertEqual(get(self.table, "J#" + digest("two"))["finished"], self.now - 899)
        self.now += 2
        self.assertEqual(self.speak("StatusIntent", device="device-b"), RESULTS["chatgpt_stale"])
        self.now += 86400
        self.assertIn("No hay", self.speak("StatusIntent"))

    def test_unknown_unlinked_expired_or_revoked_never_reads(self):
        self.assertEqual(self.speak("ChatIntent"), DENIED)
        code = "".join(re.findall("[0-9]", self.speak()))
        self.now += 301
        with self.assertRaises(ValueError):
            confirm(self.table, code, self.now)
        binding = self.pair()
        self.speak("ChatIntent")
        revoke(self.table, binding)
        self.assertEqual(self.speak("StatusIntent"), DENIED)
        self.poll()
        self.assertEqual(self.reads, [])
        self.now += 901
        self.poll()
        self.assertEqual(get(self.table, "J#" + digest("one"))["phase"], "expired")

    def test_followup_reprompts_and_incomplete_slots(self):
        self.pair()
        self.poll()
        for name in ("CodexIntent", "StatusIntent"):
            response = dispatch(request(self.now, name), self.table, "local-pilot", self.now)["response"]
            self.assertFalse(response["shouldEndSession"])
            self.assertIn("tarea 1", response["reprompt"]["outputSpeech"]["text"])
        for name in ("StatusIntent", "SubmitIntent"):
            event = request(self.now, name)
            del event["request"]["intent"]["slots"]
            response = dispatch(event, self.table, "local-pilot", self.now)["response"]
            self.assertFalse(response["shouldEndSession"])
        self.now += 91
        self.assertIn("abre puente de trabajo", self.speak("StatusIntent"))

    def test_cannot_report_future_or_mismatched_evidence(self):
        self.pair()
        self.speak("ChatIntent")
        self.poll()
        for result, timestamp in (("chatgpt_active", self.now + 5), ("chatgpt_idle", "invalid"),
                                  ("codex_verified", self.now)):
            self.table.update_item(Key={"pk": "HOST#pilot", "sk": "J#" + digest("one")},
                                   UpdateExpression="SET #r = :r, #f = :f",
                                   ExpressionAttributeNames={"#r": "result", "#f": "finished"},
                                   ExpressionAttributeValues={":r": result, ":f": timestamp})
            self.assertEqual(self.speak("StatusIntent"), RESULTS["unavailable"])

    def test_skill_locale_user_or_time_mismatch(self):
        for case in ("skill", "locale", "user", "time"):
            event = request(self.now - (200 if case == "time" else 0))
            if case == "locale":
                event["request"]["locale"] = "es-ES"
            if case == "user":
                event["session"]["user"] = {"userId": "another"}
            with self.assertRaises(ValueError):
                dispatch(event, self.table, "another" if case == "skill" else "local-pilot", self.now)

    def test_stack_defaults_to_private(self):
        stack = template()
        self.assertEqual(stack["Parameters"]["SkillId"]["Default"], "local-pilot")
        trigger = stack["Resources"]["AlexaOnly"]
        self.assertEqual(trigger["Condition"], "Linked")
        self.assertEqual(trigger["Properties"]["EventSourceToken"], {"Ref": "SkillId"})
        self.assertNotIn("AWS::Lambda::Url", str(stack))
