import unittest
from unittest.mock import Mock, patch

from ace_vae_roundtrip import wait_result


class VaeJobTests(unittest.TestCase):
    def test_done_fetches_binary_result_after_poll(self):
        client=Mock();status=Mock();status.json.return_value={'status':'done'}
        result=Mock();result.content=b'RIFF lossless output'
        client.get.side_effect=[status,result]
        process=Mock();process.poll.return_value=None
        with patch('ace_vae_roundtrip.time.monotonic',return_value=1):
            self.assertIs(wait_result(client,'http://127.0.0.1:1','job',process,2),result)
        self.assertEqual(client.get.call_args.kwargs['params'],{'id':'job','result':1})

    def test_failed_job_does_not_fetch_or_accept_audio(self):
        client=Mock();client.get.return_value.json.return_value={'status':'failed'}
        process=Mock();process.poll.return_value=None
        with patch('ace_vae_roundtrip.time.monotonic',return_value=1),self.assertRaises(RuntimeError):
            wait_result(client,'local','job',process,2)
        self.assertEqual(client.get.call_count,1)

    def test_stopped_server_does_not_keep_polling(self):
        process=Mock();process.poll.return_value=1
        client=Mock()
        with patch('ace_vae_roundtrip.time.monotonic',return_value=1),self.assertRaises(RuntimeError):
            wait_result(client,'local','job',process,2)
        client.get.assert_not_called()

    def test_deadline_prevents_polling(self):
        client=Mock()
        with patch('ace_vae_roundtrip.time.monotonic',return_value=3),self.assertRaises(TimeoutError):
            wait_result(client,'local','job',Mock(),2)
        client.get.assert_not_called()


if __name__=='__main__':unittest.main()
