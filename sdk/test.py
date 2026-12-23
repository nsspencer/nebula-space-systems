import io
import unittest
from nebula import Session, NebulaError


class StandaloneTests(unittest.TestCase):
    def test_pair_required(self):
        with Session() as client:
            self.assertFalse(client.pairing()["paired"])
            self.assertTrue(any(t["name"] == "of_catalog" for t in client.tools()))
            self.assertTrue(client.resource(client.resources()[0]["uri"]))
            with self.assertRaises(NebulaError) as exc:
                client.status()
            self.assertEqual(exc.exception.code, "PAIR_REQUIRED")
            with self.assertRaises(ValueError):
                client.call("of_new", name="invalid", revision="none", start=float("nan"), end=1)
            with self.assertRaises(TimeoutError):
                client.wait_connected(0)

    def test_interactive_grants_rejected(self):
        with self.assertRaises(ValueError):
            Session(grants=("read",))
        with self.assertRaises(ValueError):
            Session(headless=True, origin="https://invalid.example")

    def test_corrupt_download_rejected(self):
        file = {"direction": "download", "transfer": "expired", "bytes": 0, "sha256": "a" * 64}
        with Session() as client:
            with self.assertRaisesRegex(ValueError, "Checksum"):
                client.download(file, io.BytesIO())


if __name__ == "__main__":
    unittest.main()
