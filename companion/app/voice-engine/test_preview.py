"""Regression checks for audio rejection and warm inference statistics; no GPU use."""
import unittest
import numpy as np
from preview import audio_stats, summarize


class PreviewTests(unittest.TestCase):
    def test_rejects_invalid_audio_and_sample_rates(self):
        for samples, rate in (([], 24000), ([0, 0], 24000), ([float("nan")], 24000),
                              ([float("inf")], 24000), ([[.1, .2]], 24000),
                              ([.2], 0), ([.2], 24000.5)):
            with self.subTest(samples=samples, rate=rate), self.assertRaises(RuntimeError):
                audio_stats(samples, rate)

    def test_detects_clipping_and_measures_duration(self):
        result = audio_stats(np.array([.2, 1.0, -1.0, .1]), 4)
        self.assertEqual(result["durationSeconds"], 1)
        self.assertEqual(result["clippedSamples"], 2)
        self.assertEqual(result["peak"], 1)

    def test_first_inference_is_excluded_and_voices_are_separate(self):
        rows = [
            {"speaker": "Vivian", "firstInference": True, "generationSeconds": 90, "realTimeFactor": 9},
            {"speaker": "Serena", "firstInference": False, "generationSeconds": 10, "realTimeFactor": 2},
            {"speaker": "Vivian", "firstInference": False, "generationSeconds": 12, "realTimeFactor": 3},
            {"speaker": "Serena", "firstInference": False, "generationSeconds": 14, "realTimeFactor": 4},
        ]
        result = summarize(rows, 3.5)
        self.assertEqual(result["speakers"]["Vivian"]["medianWarmGenerationSeconds"], 12)
        self.assertEqual(result["speakers"]["Serena"]["medianWarmGenerationSeconds"], 12)
        self.assertEqual(result["speakers"]["Serena"]["warmRuns"], 2)
        self.assertIsNone(summarize(rows[:1], 3.5)["speakers"]["Vivian"]["medianWarmGenerationSeconds"])
        self.assertEqual(result["auditoryReview"], "pending")
        self.assertFalse(summarize(rows[:1], 3.5, 4)["complete"])
        self.assertTrue(summarize(rows, 3.5, 4)["complete"])


if __name__ == "__main__":
    unittest.main()
