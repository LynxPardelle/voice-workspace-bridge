"""Offline fixtures. From this directory run python -B -m unittest test_skill.py."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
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
        with self.assertRaisesRegex(skill.Stop, "^ASK fall") as caught:
            skill.invoke(config, "private", "get-skill-status")
        self.assertNotIn("sensitive", str(caught.exception))
        with self.assertRaises(skill.Stop):
            skill.invoke(config, "private", "other-command")
        self.assertEqual(run.call_count, 2)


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
            if self.status is None:
                return {"interactionModel": {}}, {}
            return {"interactionModel": {"es-MX": {"lastUpdateRequest": {"status": self.status}}}}, {}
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
            return {}, {"location": "/simulation/demo"}
        if op == "get-skill-simulation":
            return {"status": "SUCCESSFUL"}, {}
        self.fail("Unrecognized operation")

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
