"""Offline fixtures. From this directory run python -B -m unittest test_skill.py."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import skill


class TransportTest(unittest.TestCase):
    @patch("skill.subprocess.run")
    def test_isolated_arguments_and_redacted_failure(self, run):
        config = {"askPath": "ask.cmd"}
        run.return_value.returncode = 0
        run.return_value.stdout = b'{"statusCode":200,"body":{"skills":[]},"headers":{}}'
        body, _ = skill.invoke(config, "private", "list-skills-for-vendor", "--max-results", "50")
        self.assertEqual(body, {"skills": []})
        self.assertFalse(run.call_args.kwargs["shell"])
        self.assertEqual(run.call_args.args[0][-3:], ["--profile", "vwb", "--full-response"])
        run.return_value.returncode = 1
        run.return_value.stdout = b"sensitive data"
        run.return_value.stderr = b""
        with self.assertRaisesRegex(skill.Stop, "^ASK fall") as caught:
            skill.invoke(config, "private", "get-skill-status")
        self.assertNotIn("sensitive", str(caught.exception))
        with self.assertRaises(skill.Stop):
            skill.invoke(config, "private", "other-command")
        self.assertEqual(run.call_count, 2)

    @patch("skill.subprocess.run")
    def test_missing_vendor_is_distinct_from_profile_and_authorization_failures(self, run):
        run.return_value.stdout = b"private"
        run.return_value.returncode = 1
        for raw, expected in (
            (b"Required parameter vendorId was null or undefined when calling callListSkillsForVendorV1.",
             "Falta vendorId"),
            (b"Can't resolve profile [private] as it doesn't exist.", "Falta configurar"),
            (b"Refresh LWA tokens failed, please run ask configure", "autorizar"),
            (b"The auth token is invalid/expired", "autorizar"),
            (b'{"statusCode": 401}', "autorizar"),
            (b"Unauthorized", "autorizar"),
        ):
            run.return_value.stderr = raw + b" private"
            with self.assertRaisesRegex(skill.Stop, expected) as caught:
                skill.invoke({"askPath": "ask.cmd"}, "private", "list-skills-for-vendor")
            self.assertNotIn("private", str(caught.exception))
        run.return_value.returncode = 0
        run.return_value.stdout = b'{"statusCode":403,"body":"private"}'
        with self.assertRaisesRegex(skill.Stop, "autorizar"):
            skill.invoke({"askPath": "ask.cmd"}, "private", "list-skills-for-vendor")


class SkillTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "pilot.local.json"
        # Windows runners can supply a short 8.3 path for the temporary directory.
        cli = Path(temp.name) / "TOOLS~1" / "ask.cmd"
        cli.parent.mkdir()
        cli.touch()
        self.config = {
            "askPath": str(cli), "region": "us-east-1", "table": "demo",
            "lambdaArn": "arn:aws:lambda:us-east-1:" + "0" * 12 + ":function:demo",
        }
        self.skill_id = "amzn1.ask.skill." + str(uuid4())
        self.write()
        self.calls = []
        self.status = None
        self.manifest_status = "SUCCEEDED"
        self.templates = skill.templates(self.config["lambdaArn"])
        mocked = patch.object(skill, "invoke", side_effect=self.invoke)
        self.mock = mocked.start()
        self.addCleanup(mocked.stop)

    def write(self):
        self.path.write_text(json.dumps(self.config), encoding="utf-8")

    def invoke(self, config, work, op, *args):
        self.calls.append(op)
        if op == "list-skills-for-vendor":
            return {"skills": []}, {}
        if op == "create-skill-for-vendor":
            self.assertEqual(json.loads((Path(work) / "skill.json").read_text(encoding="utf-8")), self.templates[0])
            return {"skillId": self.skill_id}, {}
        self.assertIn(self.skill_id, args)
        if op == "get-skill-status":
            models = {"es-MX": {"lastUpdateRequest": {"status": self.status}}} if self.status else {}
            return {"manifest": {"lastUpdateRequest": {"status": self.manifest_status}},
                    "interactionModel": models}, {}
        self.assertIn("development", args)
        if op == "get-skill-manifest":
            return self.templates[0], {}
        if op == "set-interaction-model":
            self.status = "SUCCEEDED"
            return {}, {}
        if op == "get-interaction-model":
            return self.templates[1], {}
        if op == "set-skill-enablement":
            self.assertNotIn("live", args)
            return {}, {}
        if op == "simulate-skill":
            self.assertIn("abre puente de trabajo", args)
            return {"id": "demo"}, {"location": "/simulations/demo?test=1"}
        if op == "get-skill-simulation":
            self.assertEqual(args[-1], "demo")
            return {"status": "SUCCESSFUL", "id": "demo", "result": self.launch()}, {}
        self.fail("Unrecognized operation")

    def launch(self):
        event = {"session": {"application": {"applicationId": self.skill_id}},
                 "request": {"type": "LaunchRequest", "locale": "es-MX"}}
        speech = {"type": "PlainText", "text": "Dispositivo sin vincular. Tu código temporal es privado."}
        return {"skillExecutionInfo": {"invocations": [{
            "invocationRequest": {"body": event, "endpoint": self.config["lambdaArn"]},
            "invocationResponse": {"body": {"response": {"outputSpeech": speech}}},
        }]}}

    def test_doctor_detects_login_without_registration_before_accessing_catalog(self):
        self.mock.side_effect = [({"vendors": []}, {})]
        with self.assertRaisesRegex(skill.Stop, "registro de Amazon Developer"):
            skill.execute("doctor", self.path)
        self.assertEqual([c.args[2] for c in self.mock.call_args_list], ["get-vendor-list"])

    def test_doctor_detects_pending_profile_binding_after_registration(self):
        self.mock.side_effect = [({"vendors": [{"id": "private"}]}, {}), skill.Stop("Falta vendorId")]
        with self.assertRaisesRegex(skill.Stop, "configurar el perfil") as error:
            skill.execute("doctor", self.path)
        self.assertNotIn("private", str(error.exception))

    def test_doctor_uses_configured_profile_and_does_not_modify_private_config(self):
        original = self.path.read_bytes()
        self.mock.side_effect = [({"vendors": [{"id": "private"}, {"id": "other"}]}, {}),
                                 ({"skills": [{"skillId": "private"}]}, {})]
        message = skill.execute("doctor", self.path)
        self.assertIn("lectura", message)
        self.assertNotIn("private", message)
        self.assertEqual([c.args[2:] for c in self.mock.call_args_list],
                         [("get-vendor-list",), ("list-skills-for-vendor", "--max-results", "1")])
        self.assertEqual(self.path.read_bytes(), original)

    def test_manifest_timeout_and_failure_preserve_id_before_any_manifest_read(self):
        for state, expected in (("IN_PROGRESS", "sin confirmar"), ("FAILED", "rechazó")):
            self.manifest_status = state
            with self.assertRaisesRegex(skill.Stop, expected):
                skill.execute("create", self.path, 1)
            self.assertEqual(skill.load(self.path)["skillId"], self.skill_id)
            self.assertNotIn("get-skill-manifest", self.calls)
        self.manifest_status = "SUCCEEDED"
        skill.execute("create", self.path, 1)
        self.assertEqual(self.calls.count("create-skill-for-vendor"), 1)
        self.assertEqual(self.calls[-2:], ["get-skill-status", "get-skill-manifest"])

    @patch("skill.time.sleep")
    def test_manifest_lag_is_polled(self, sleep):
        ask = Mock(side_effect=[({}, {}), ({"manifest": {"lastUpdateRequest": {"status": "IN_PROGRESS"}}}, {}),
                                ({"manifest": {"lastUpdateRequest": {"status": "SUCCEEDED"}}}, {})])
        skill.wait_for_manifest(ask, ("--skill-id", self.skill_id), 3)
        self.assertEqual(sleep.call_count, 2)
        self.assertEqual(ask.call_count, 3)

    def test_simulation_rejects_conflicting_ids_and_status_without_launch(self):
        ready = {"interactionModel": {"es-MX": {"lastUpdateRequest": {"status": "SUCCEEDED"}}}}
        for initial, poll in (
            (({"id": "demo"}, {"location": "/simulations/other"}), {}),
            (({"id": "demo"}, {}), {"id": "other", "status": "SUCCESSFUL", "result": self.launch()}),
            (({}, {"location": "/simulations/demo"}), {"status": "SUCCESSFUL"}),
            (({"id": "demo"}, {}), {"status": "SUCCESSFUL", "result": {"error": {"message": "private"}}}),
            (({"id": "demo"}, {}), {"status": "IN_PROGRESS"}),
            (({"id": "demo"}, {}), {"status": "FAILED"}),
        ):
            ask = Mock(side_effect=[(ready, {}), initial, (poll, {})])
            with self.assertRaises(skill.Stop) as caught:
                skill.simulate(ask, ("--skill-id", self.skill_id), 1, self.config["lambdaArn"])
            self.assertNotIn("private", str(caught.exception))
            self.assertEqual([c.args[0] for c in ask.call_args_list].count("simulate-skill"), 1)

    def test_launch_checks_identity_and_expected_speech(self):
        result = self.launch()
        invocation = result["skillExecutionInfo"]["invocations"][0]
        source = invocation["invocationRequest"]
        speech = invocation["invocationResponse"]["body"]["response"]["outputSpeech"]
        speech["text"] = "Di estado del puente, estado de código para comprobar Codex."
        skill.verify_launch(result, self.skill_id, self.config["lambdaArn"])
        for obj, key, value in ((source, "endpoint", "private"),
                                (source["body"]["request"], "type", "IntentRequest"),
                                (source["body"]["request"], "locale", "en-US"),
                                (source["body"]["session"]["application"], "applicationId", "private"),
                                (speech, "text", "No puedo verificar esta solicitud."),
                                (result["skillExecutionInfo"], "invocations", [invocation, invocation])):
            with patch.dict(obj, {key: value}), self.assertRaisesRegex(skill.Stop, "no confirmó"):
                skill.verify_launch(result, self.skill_id, self.config["lambdaArn"])

    def test_idempotent_create_build_and_fixed_simulation(self):
        skill.execute("prepare", self.path)
        self.mock.assert_not_called()
        for mode in ["create", "create", "build", "build", "status", "enable", "simulate"]:
            result = skill.execute(mode, self.path, 1)
            for value in [self.skill_id, self.config["lambdaArn"], str(self.path)]:
                self.assertNotIn(value, result)
        self.assertEqual(skill.load(self.path)["skillId"], self.skill_id)
        self.assertEqual(self.calls.count("create-skill-for-vendor"), 1)
        self.assertEqual(self.calls.count("set-interaction-model"), 1)

    def test_lost_response_cannot_create_twice(self):
        self.mock.side_effect = [({"skills": []}, {}), TimeoutError("private")]
        for _ in range(2):
            with self.assertRaisesRegex(skill.Stop, "incierto"):
                skill.execute("create", self.path)
        self.assertEqual(self.mock.call_count, 2)
        self.assertNotIn("skillId", skill.load(self.path))

    def test_collision_on_second_page_and_different_endpoint_are_blocked(self):
        self.mock.side_effect = [
            ({"skills": [], "nextToken": "next"}, {}),
            ({"skills": [{"nameByLocale": {"es-MX": "puente de trabajo"}}]}, {}),
        ]
        with self.assertRaisesRegex(skill.Stop, "ese nombre"):
            skill.execute("create", self.path)
        self.config["skillId"] = self.skill_id
        self.write()
        self.mock.side_effect = self.invoke
        self.templates[0]["manifest"]["apis"]["custom"]["endpoint"]["uri"] = "unrelated"
        with self.assertRaisesRegex(skill.Stop, "diferente"):
            skill.execute("build", self.path)
        self.assertEqual(self.calls, ["get-skill-manifest"])

    def test_profile_injection_and_repeated_build_while_pending_are_rejected(self):
        self.config.update(askProfile="bad&profile", skillId=self.skill_id)
        self.write()
        with self.assertRaisesRegex(skill.Stop, "Perfil"):
            skill.execute("status", self.path)
        self.mock.assert_not_called()
        self.config["askProfile"] = "demo"
        self.write()
        self.status = "IN_PROGRESS"
        with self.assertRaisesRegex(skill.Stop, "sin confirmar"):
            skill.execute("build", self.path, 1)
        self.assertNotIn("set-interaction-model", self.calls)


if __name__ == "__main__":
    unittest.main()
