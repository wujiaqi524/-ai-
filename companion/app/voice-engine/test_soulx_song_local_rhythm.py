import unittest
from soulx_song_local_rhythm import retime


class LocalRhythmTests(unittest.TestCase):
    def test_changes_only_selected_absolute_boundaries_and_preserves_other_fields(self):
        meta={'duration':'.4 .2 .2 .2 .4','f0':'unchanged','text':'rest bu tai gan tail'}
        new=retime(meta,{1:18,2:27})
        self.assertEqual(new['duration'],'0.360000 0.180000 0.260000 0.200000 0.400000')
        self.assertEqual(new['f0'],meta['f0']);self.assertEqual(meta['duration'],'.4 .2 .2 .2 .4')

    def test_rejects_reversed_or_collapsed_boundaries(self):
        for change in [{1:30},{0:1},{1:1.5}]:
            with self.assertRaises(ValueError):retime({'duration':'.4 .2 .4'},change)


if __name__=='__main__':unittest.main()
