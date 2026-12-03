"""Offline regression tests for inventory recovery and model readiness."""
import copy
import hashlib
import io
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import Mock

from model_files import (REPO, REVISION, TREE_URL, REQUIRED, atomic_json, cached_tree,
                         load_tree, model_issues, validate_files)


class Response(io.BytesIO):
    def __init__(self, files, headers=None):
        super().__init__(json.dumps(files).encode())
        self.headers = headers or {}


class ModelFilesTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.cache = self.root / "model-tree.json"
        self.files = []
        for name in sorted(REQUIRED):
            payload = name.encode()
            item = {"type": "file", "path": name, "size": len(payload),
                    "oid": hashlib.sha1(f"blob {len(payload)}\0".encode() + payload).hexdigest()}
            if name.endswith(".safetensors"):
                item["lfs"] = {"oid": hashlib.sha256(payload).hexdigest(), "size": len(payload)}
            self.files.append(item)

    def cache_files(self, **changes):
        atomic_json(self.cache, {"repository": REPO, "revision": REVISION,
                                "source": TREE_URL, "files": self.files, **changes})

    def test_retry_then_cache_then_offline_reuse(self):
        opener = Mock(side_effect=[TimeoutError(), Response(self.files)])
        sleep = Mock()
        self.assertEqual(load_tree(cache=self.cache, opener=opener, sleep=sleep), self.files)
        self.assertEqual(opener.call_count, 2)
        self.assertEqual(cached_tree(self.cache), self.files)
        forbidden = Mock(side_effect=AssertionError("Unexpected network request"))
        self.assertEqual(load_tree(cache=self.cache, offline=True, opener=forbidden), self.files)
        self.assertEqual(load_tree(cache=self.cache, opener=forbidden), self.files)
        forbidden.assert_not_called()

    def test_network_failure_uses_cache_when_refreshing(self):
        self.cache_files()
        opener = Mock(side_effect=TimeoutError())
        self.assertEqual(load_tree(cache=self.cache, refresh=True, opener=opener, sleep=Mock()), self.files)
        self.assertEqual(opener.call_count, 3)

    def test_failure_preserves_partial_data(self):
        partial = self.root / "model.safetensors.part"
        partial.write_bytes(b"downloaded prefix")
        opener = Mock(side_effect=TimeoutError())
        with self.assertRaisesRegex(RuntimeError, "partial downloads preserved"):
            load_tree(cache=self.cache, opener=opener, sleep=Mock())
        self.assertEqual(opener.call_count, 3)
        self.assertEqual(partial.read_bytes(), b"downloaded prefix")
        self.assertFalse(self.cache.exists())

    def test_wrong_revision_and_invalid_cache_rejected_offline(self):
        for changes in ({"revision": "different"}, {"source": "https://example.invalid"}, {"files": []}):
            with self.subTest(changes=changes):
                self.cache_files(**changes)
                with self.assertRaisesRegex(RuntimeError, "No valid pinned inventory"):
                    load_tree(cache=self.cache, offline=True)

    def test_unsafe_path_duplicate_missing_hash_and_incomplete_rejected(self):
        for patch in ({"path": "../outside"}, {"path": "C:/outside"}, {"path": "a\\b"},
                      {"path": "/outside"}, {"path": "a/./b"}, {"size": True},
                      {"oid": "invalid"}, {"lfs": "invalid"}, {"size": 0}):
            files = copy.deepcopy(self.files)
            files[0].update(patch)
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                validate_files(files)
        for files in ([], self.files[:-1], self.files + [self.files[0]]):
            with self.assertRaises(ValueError):
                validate_files(files)

    def test_pagination_and_malformed_remote_do_not_replace_good_cache(self):
        self.cache_files()
        before = self.cache.read_bytes()
        for response in (Response(self.files, {"Link": "next"}), Response([])):
            with self.assertRaises(ValueError):
                load_tree(cache=self.cache, refresh=True, opener=Mock(return_value=response), sleep=Mock())
            self.assertEqual(self.cache.read_bytes(), before)

    def test_http_rejection_is_not_retried(self):
        opener = Mock(side_effect=urllib.error.HTTPError(TREE_URL, 403, "Forbidden", {}, None))
        with self.assertRaises(RuntimeError):
            load_tree(cache=self.cache, opener=opener, sleep=Mock())
        self.assertEqual(opener.call_count, 1)

    def test_rate_limit_respects_retry_after(self):
        error = urllib.error.HTTPError(TREE_URL, 429, "Rate limited", {"Retry-After": "10"}, None)
        sleep = Mock()
        load_tree(cache=self.cache, opener=Mock(side_effect=[error, Response(self.files)]), sleep=sleep)
        sleep.assert_called_once_with(10)
        opener = Mock(side_effect=urllib.error.HTTPError(TREE_URL, 429, "Rate limited", {"Retry-After": "120"}, None))
        with self.assertRaises(RuntimeError):
            load_tree(cache=self.root / "uncached.json", opener=opener, sleep=Mock())
        self.assertEqual(opener.call_count, 1)

    def test_model_partial_missing_corrupt_and_valid_files(self):
        self.assertEqual(len(model_issues(self.root, self.files)), len(self.files))
        for item in self.files:
            file = self.root / item["path"]
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(item["path"].encode())
        self.assertEqual(model_issues(self.root, self.files), [])
        file = self.root / "model.safetensors"
        file.rename(file.with_suffix(".safetensors.part"))
        self.assertIn("Missing: model.safetensors", model_issues(self.root, self.files)[0])
        file.write_bytes(b"x" * len("model.safetensors"))
        self.assertIn("hash mismatch", model_issues(self.root, self.files)[0])


if __name__ == "__main__":
    unittest.main()
