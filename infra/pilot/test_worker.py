"""Pruebas sin red, credenciales ni procesos externos."""
import io
import json
import os
import subprocess
import unittest
from contextlib import redirect_stdout
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock, patch

if __package__:
    from . import worker
else:
    import worker

NOW = 1_700_000_000
TOKEN = "a" * 64
JOB = "J#" + TOKEN
BINDING = "B#" + "b" * 64
QUEUE = f"Q#{NOW:013d}#{TOKEN}"
CONFIG = {
    "region": "us-east-1", "roleArn": "arn:aws:iam::000000000000:role/PilotTest",
    "table": "SyntheticTable", "home": str(Path(Path.cwd().anchor) / "synthetic"),
    "probeRequest": "example", "host": "test-host", "target": "test-chat", "device": "desk",
}


class Conflict(Exception):
    response = {"Error": {"Code": "TransactionCanceledException"},
                "CancellationReasons": [{"Code": "ConditionalCheckFailed"}]}


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.now = NOW
        self.queue = {**worker.key(QUEUE), "job": JOB, "binding": BINDING, "expires": Decimal(NOW + 86400)}
        self.job = {**worker.key(JOB), "binding": BINDING, "phase": "queued", "product": "codex",
                    "task": "progress", "expires": Decimal(NOW + 86400), "deadline": Decimal(NOW + 900)}
        self.binding = {"enabled": True}
        self.table = Mock()
        self.table.name = CONFIG["table"]
        self.table.query.return_value = {"Items": [self.queue]}
        self.table.get_item.side_effect = self.get
        self.tx = self.table.meta.client.transact_write_items
        self.read = Mock(return_value="codex_verified")
        self.service = worker.Worker(self.table, CONFIG, clock=lambda: self.now, reader=self.read)

    def get(self, **params):
        self.assertTrue(params["ConsistentRead"])
        self.assertEqual(params["Key"]["pk"], "HOST#pilot")
        rows = {JOB: self.job, BINDING: self.binding}
        return {"Item": rows[params["Key"]["sk"]].copy()}

    def test_conditional_claim_check_and_completion(self):
        self.service.poll()
        query = self.table.query.call_args.kwargs
        self.assertEqual(query["ExpressionAttributeValues"], {":pk": "HOST#pilot", ":prefix": "Q#"})
        self.assertTrue(query["ScanIndexForward"] and query["ConsistentRead"])
        self.assertEqual(query["Limit"], 10)
        self.read.assert_called_once_with(CONFIG, "codex", "progress", 45)
        self.assertEqual(self.tx.call_count, 2)
        for call in self.tx.call_args_list:
            check, update = call.kwargs["TransactItems"]
            self.assertEqual(check["ConditionCheck"]["Key"], worker.key(BINDING))
            self.assertIn("#enabled = :yes", check["ConditionCheck"]["ConditionExpression"])
            self.assertEqual(update["Update"]["Key"], worker.key(JOB))
            self.assertIn("#deadline > :now", update["Update"]["ConditionExpression"])
        claim, finish = (call.kwargs["TransactItems"][1]["Update"] for call in self.tx.call_args_list)
        self.assertIn("#lease <= :now", claim["ConditionExpression"])
        self.assertIn("#owner = :owner AND #lease > :now", finish["ConditionExpression"])
        self.assertIn("#finished = :now", finish["UpdateExpression"])
        self.assertEqual(claim["ExpressionAttributeValues"][":lease"], NOW + 75)
        self.assertEqual(claim["ExpressionAttributeValues"][":owner"], finish["ExpressionAttributeValues"][":owner"])
        self.assertEqual(finish["ExpressionAttributeValues"][":result"], "codex_verified")
        self.assertEqual(self.table.delete_item.call_args.kwargs["Key"], worker.key(QUEUE))
        self.assertEqual(self.service.counts["done"], 1)

    def test_no_foreign_queue_or_binding_can_select_the_runtime(self):
        bad = [
            {**self.queue, "pk": "other"}, {**self.queue, "job": "J#" + "c" * 64},
            {**self.queue, "binding": "B#" + "f" * 64}, {**self.queue, "expires": NOW},
            {**self.queue, "sk": JOB}, {**self.queue, "binding": "wrong"},
        ]
        self.table.query.return_value = {"Items": bad}
        self.service.poll()
        self.assertEqual(self.service.counts["skipped"], len(bad))
        self.read.assert_not_called()
        self.tx.assert_not_called()
        self.table.delete_item.assert_not_called()

    def test_expiry_and_heartbeat(self):
        self.job["deadline"] = NOW
        self.service.poll()
        self.assertEqual(self.table.update_item.call_args.kwargs["Key"], worker.key(JOB))
        self.assertEqual(self.service.counts["expired"], 1)
        self.read.assert_not_called()
        self.table.query.return_value = {"Items": []}
        self.now += 59
        self.service.poll()
        self.table.put_item.assert_called_once_with(Item={**worker.key("HEALTH"), "seen": NOW, "expires": NOW + 180})
        self.now += 1
        self.service.poll()
        self.assertEqual(self.table.put_item.call_count, 2)

    def test_fail_closed_on_invalid_jobs_or_expired_bindings(self):
        for changes in ({"product": "other"}, {"task": "other"}, {"phase": "unrecognized"}, {"expires": None}):
            with patch.dict(self.job, changes):
                self.service.poll()
        for changes in ({"enabled": False}, {"enabled": 1}, {"expires": NOW}):
            with patch.dict(self.binding, changes):
                self.service.poll()
        self.read.assert_not_called()
        self.tx.assert_not_called()
        self.table.delete_item.assert_not_called()

    def test_revoked_after_read_or_late_result_cannot_be_committed(self):
        def revoke(*_):
            self.binding["enabled"] = False
            return "codex_verified"

        self.read.side_effect = revoke
        self.service.poll()
        self.assertEqual(self.tx.call_count, 1)
        self.binding["enabled"] = True

        def delay(*_):
            self.now += 75
            return "codex_verified"

        self.read.side_effect = delay
        self.service.poll()
        self.assertEqual(self.tx.call_count, 2)
        self.table.delete_item.assert_not_called()

    def test_lost_claim_and_concurrent_revocation_do_not_acknowledge(self):
        self.tx.side_effect = [Conflict(), None, Conflict()]
        self.service.poll()
        self.read.assert_not_called()
        self.service.poll()
        self.read.assert_called_once()
        self.table.delete_item.assert_not_called()
        self.assertEqual(self.service.counts["skipped"], 2)

    def test_running_lease_excludes_competitors_and_allows_read_only_recovery(self):
        self.job.update(phase="running", lease=Decimal(NOW + 75))
        self.service.poll()
        self.read.assert_not_called()
        self.now += 75
        self.service.poll()
        self.read.assert_called_once()
        self.assertEqual(self.service.counts["done"], 1)

    def test_restart_after_unconfirmed_write_only_removes_terminal_queue_record(self):
        self.tx.side_effect = [None, TimeoutError()]
        with self.assertRaises(TimeoutError):
            self.service.poll()
        self.table.delete_item.assert_not_called()
        self.job.update(phase="done", result="codex_verified")
        restarted = worker.Worker(self.table, CONFIG, lambda: self.now, self.read)
        restarted.poll()
        self.assertEqual(restarted.counts["cleaned"], 1)
        self.assertEqual(self.table.delete_item.call_args.kwargs["Key"], worker.key(QUEUE))
        self.read.assert_called_once()

    def test_only_allowed_status_codes_cross_the_boundary(self):
        for product, task, value, expected in (
            ("codex", "progress", "chatgpt_idle", "unavailable"),
            ("chatgpt", "progress", "chatgpt_active", "chatgpt_active"),
            ("chatgpt", "progress", "codex_verified", "unavailable"),
            ("chatgpt", "pending", "none_pending", "none_pending"),
            ("chatgpt", "pending", {"private": True}, "unavailable"),
            ("chatgpt", "progress", "unexpected private content", "unavailable"),
        ):
            self.job.update(product=product, task=task)
            self.read.return_value = value
            self.service.poll()
            update = self.tx.call_args.kwargs["TransactItems"][1]["Update"]
            self.assertEqual(update["ExpressionAttributeValues"][":result"], expected)

    def test_node_receives_only_local_references_via_stdin(self):
        with patch.dict(os.environ, {"AWS_PROFILE": "test", "aws_region": "test", "AWS_SESSION_TOKEN": "test",
                                     "OPENAI_API_KEY": "test", "NODE_OPTIONS": "test"}, clear=True), \
                patch.object(subprocess, "run") as run:
            run.return_value.stdout = b'"codex_verified"\n'
            self.assertEqual(worker.read_status(CONFIG, "codex", "progress", 30), "codex_verified")
            self.assertEqual(run.call_args.args[0], ["node", "packages/runtimes/pilot/run.mjs"])
            params = run.call_args.kwargs
            self.assertFalse(params["shell"])
            self.assertEqual(params["env"], {})
            self.assertEqual(set(json.loads(params["input"])), set(worker.LOCAL) | {"product", "task"})
            self.assertEqual(params["stderr"], subprocess.DEVNULL)
            run.side_effect = subprocess.TimeoutExpired("node", 30)
            self.assertEqual(worker.read_status(CONFIG, "codex", "progress", 30), "unavailable")

    def test_config_is_strict_and_defaults_to_ten_seconds(self):
        with patch.object(Path, "read_text", return_value=json.dumps(CONFIG)):
            self.assertEqual(worker.load_config("test")["interval"], 10)
        for changes in ({"interval": 0}, {"interval": True}, {"host": "bad id"}, {"extra": "field"}):
            with patch.object(Path, "read_text", return_value=json.dumps({**CONFIG, **changes})):
                with self.assertRaises(ValueError):
                    worker.load_config("test")

    def test_cli_summarizes_only_counters_without_network_or_local_reads(self):
        for failing in (False, True):
            stdout = io.StringIO()
            self.table.query.return_value = {"Items": []}
            self.table.query.side_effect = RuntimeError("private") if failing else None
            with patch.object(worker, "connect", return_value=self.table), \
                    patch.object(worker, "load_config", return_value=CONFIG), redirect_stdout(stdout):
                code = worker.main(["--config", "test", "--once"])
            self.assertEqual(code, int(failing))
            counts = json.loads(stdout.getvalue())
            self.assertTrue(all(type(v) is int for v in counts.values()))
            self.assertEqual(counts["errors"], int(failing))
            self.assertNotIn("private", stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
