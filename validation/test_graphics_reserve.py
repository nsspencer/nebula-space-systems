"""Small deterministic checks. Does not allocate test buffers or launch a child."""
import unittest
from guarded_graphics import stable_headroom


class GraphicsReserve(unittest.TestCase):
    def test_defer_one_start(self):
        readings = iter([5000, 8192, 8192, 8191] + [8192] * 13)
        now = [0]
        def sleep(seconds):
            now[0] += seconds
        stable_headroom(lambda: next(readings), 8192, 120, lambda: now[0], sleep)
        self.assertEqual(now[0], 160)
        self.assertIsNone(next(readings, None))


if __name__ == '__main__':
    unittest.main()
