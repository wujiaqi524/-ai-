import unittest
from singing_material_inventory import matches_voice


class MaterialTests(unittest.TestCase):
    def test_only_matching_synthesized_A_identity_is_counted(self):
        voice={'id':'A','sha256':'locked'}
        record={'engine':'breeze-cpp','voiceMode':'saved-reference','savedVoice':dict(voice)}
        self.assertTrue(matches_voice(record,voice))
        for field,value in [('savedVoice',{'id':'B','sha256':'locked'}),('savedVoice',{'id':'A','sha256':'other'}),
                            ('savedVoice',None),('engine','other'),('voiceMode','text-design')]:
            self.assertFalse(matches_voice({**record,field:value},voice))


if __name__=='__main__':
    unittest.main()
