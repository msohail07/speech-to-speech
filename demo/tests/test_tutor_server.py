"""The public entry points should serve the voice-only tutor, not the legacy demo."""
import unittest

from fastapi.testclient import TestClient
from server import app


class TutorPageTest(unittest.TestCase):
    def test_both_entry_points_serve_tutor_without_camera_controls(self):
        with TestClient(app) as client:
            for path in ("/", "/index.html"):
                with self.subTest(path=path):
                    response = client.get(path)
                    self.assertEqual(response.status_code, 200)
                    self.assertIn("Orbit · Math, together", response.text)
                    self.assertNotIn("cam-video", response.text)
                    self.assertNotIn("camera_snapshot", response.text)
                    self.assertEqual(response.headers.get("cache-control"), "no-store")


if __name__ == "__main__":
    unittest.main()
