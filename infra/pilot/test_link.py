"""Vinculación de dispositivos con tabla efímera y datos ficticios."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import boto3
from botocore.exceptions import ClientError
from moto import mock_aws

import link
from handler import digest, get, key


@mock_aws
class LinkTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.local = Path(directory.name) / "echo-test.local.json"
        self.table = boto3.resource("dynamodb", region_name="us-east-1").create_table(
            TableName="pilot-test", BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k in ("pk", "sk")],
            KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"},
                       {"AttributeName": "sk", "KeyType": "RANGE"}],
        )
        self.now = 1800000000
        self.binding = "B#" + digest("device-a")
        self.other = "B#" + digest("device-b")

    def offer(self, code="123456", binding=None, ttl=300):
        self.table.put_item(Item={**key("C#" + digest(code)), "binding": binding or self.binding,
                                  "expires": self.now + ttl})

    def pair(self, code="123456"):
        return link.pair_device(self.table, self.local, lambda: code, lambda: self.now)

    def test_invalid_and_expired_codes_do_not_reserve_alias(self):
        self.offer(ttl=0)
        for code in ("123456", "345678", "invalid"):
            with self.assertRaises(ValueError):
                self.pair(code)
            self.assertFalse(self.local.exists())
        self.offer(code="234567")
        self.pair("234567")
        self.assertTrue(get(self.table, self.binding)["enabled"])
        self.assertEqual(get(self.table, "C#" + digest("234567")), {})

    def test_lost_response_is_reconciled_without_another_code_or_write(self):
        self.offer()
        client = self.table.meta.client
        commit = client.transact_write_items

        def interrupted(**request):
            commit(**request)
            raise TimeoutError()

        with patch.object(client, "transact_write_items", side_effect=interrupted) as tx:
            self.pair()
            prompt = Mock(side_effect=AssertionError("No se debe volver a pedir el código"))
            link.pair_device(self.table, self.local, prompt, lambda: self.now)
            prompt.assert_not_called()
            tx.assert_called_once()
        row = link.reference(self.local, self.table)
        self.assertEqual(set(row), {"table", "binding", "nonce"})
        active = get(self.table, self.binding)
        self.assertEqual(active["linkProof"], link.fingerprint(self.local, row))
        self.assertNotIn(row["nonce"], json.dumps(active))

    def test_pending_reservation_requires_fresh_code_from_same_device(self):
        self.offer()
        with patch.object(self.table.meta.client, "transact_write_items", side_effect=TimeoutError()):
            with self.assertRaises(TimeoutError):
                self.pair()
        before = self.local.read_bytes()
        self.now += 301
        self.offer("234567", self.other)
        with self.assertRaises(ValueError):
            self.pair("234567")
        self.assertEqual(self.local.read_bytes(), before)
        self.assertFalse(get(self.table, self.other))
        self.offer("345678")
        self.pair("345678")
        self.assertTrue(get(self.table, self.binding)["enabled"])
        self.assertEqual(self.local.read_bytes(), before)

    def test_proposal_replaced_between_validation_and_commit_is_rejected(self):
        self.offer()
        old = link.proposal(self.table, "123456", self.now)
        for binding, ttl in ((self.other, 300), (self.binding, 301)):
            self.offer(binding=binding, ttl=ttl)
            with self.assertRaises(ClientError):
                link.consume(self.table, old, self.now)
            self.assertFalse(get(self.table, self.binding))
            self.assertFalse(get(self.table, self.other))
            self.assertTrue(get(self.table, "C#" + digest("123456")))

    def test_foreign_winner_cannot_be_recovered_or_revoked(self):
        self.offer()
        row = link.reserve(self.local, self.table, self.binding)
        foreign = dict(row, nonce="f" * 64)
        link.consume(self.table, link.proposal(self.table, "123456", self.now),
                     self.now, proof=link.fingerprint(self.local, foreign))
        with self.assertRaises(ValueError):
            self.pair()
        for proof in (None, link.fingerprint(self.local, row)):
            with self.assertRaises(ClientError):
                link.revoke(self.table, self.binding, proof)
        self.assertTrue(get(self.table, self.binding)["enabled"])

    def test_existing_alias_copy_and_revocation_never_allow_reassignment(self):
        self.offer()
        self.pair()
        with self.assertRaises(FileExistsError):
            link.reserve(self.local, self.table, self.other)
        row = link.reference(self.local, self.table)
        copy = self.local.with_name("echo-other.local.json")
        copy.write_bytes(self.local.read_bytes())
        with self.assertRaises(ValueError):
            link.pair_device(self.table, copy, lambda: "123456", lambda: self.now)
        link.revoke(self.table, self.binding, link.fingerprint(self.local, row))
        with self.assertRaises(ValueError):
            self.pair()
        self.assertFalse(get(self.table, self.binding)["enabled"])

    def test_temporary_smoke_binding_cannot_be_claimed_via_local_alias(self):
        self.offer()
        binding = link.confirm(self.table, "123456", self.now, expires=self.now + 3600)
        self.offer("234567")
        with self.assertRaises(ValueError):
            self.pair("234567")
        self.assertFalse(self.local.exists())
        self.assertEqual(get(self.table, binding)["expires"], self.now + 3600)
        link.revoke(self.table, binding)
        self.assertFalse(get(self.table, binding)["enabled"])


if __name__ == "__main__":
    unittest.main()
