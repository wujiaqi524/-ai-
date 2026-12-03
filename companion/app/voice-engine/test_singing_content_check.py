import unittest
from singing_content_check import normalize, edit_distance, fold_observed_variants


class ContentCheckTests(unittest.TestCase):
    def test_variants_are_reported_separately_and_real_missing_char_is_retained(self):
        expected=normalize('晚风轻轻吹过来，今天心情很愉快。')
        recognized=normalize('晚風輕輕吹過來,今天心情很愉快。')
        self.assertEqual(edit_distance(expected,recognized),5)
        self.assertEqual(edit_distance(expected,fold_observed_variants(recognized)),0)
        self.assertEqual(edit_distance('轻轻说声晚安呀','轻说声晚安呀'),1)
        self.assertEqual(edit_distance('星光','星光光'),1)
        self.assertEqual(edit_distance('星光','心光'),1)


if __name__=='__main__':
    unittest.main()
