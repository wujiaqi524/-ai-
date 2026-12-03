import unittest
from singing_reference_audit import annotation_warnings


class ReferenceAuditTests(unittest.TestCase):
    def test_flags_suspicious_syllables_but_does_not_flag_rests_or_modify_input(self):
        meta = {'text':'甲 <SP> 乙 丙','phoneme':'zh_jia3 <SP> zh_yi3 zh_bing3','duration':'.02 1.2 .3 1.0'}
        before = dict(meta)
        warnings = annotation_warnings(meta)
        self.assertEqual([x['index'] for x in warnings], [0,3])
        self.assertEqual(meta,before)


if __name__ == '__main__':
    unittest.main()
