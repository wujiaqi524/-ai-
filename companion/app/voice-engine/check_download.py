"""Offline integration checks for resumed ranges and final integrity checks."""
import hashlib
import http.server
import os
import tempfile
import threading
from pathlib import Path
from resumable import fetch_verified

data = os.urandom(2 * 1024 * 1024 + 123)
interrupted = False
requests = []


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        global interrupted
        start, end = map(int, self.headers["Range"].removeprefix("bytes=").split("-"))
        requests.append(start)
        self.send_response(206)
        self.send_header("Content-Range", f"bytes {start}-{end}/{len(data)}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        if not interrupted:
            interrupted = True
            self.wfile.write(data[start:start + 128 * 1024])
            self.close_connection = True
        else:
            self.wfile.write(data[start:end + 1])


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
try:
    cache = Path(__file__).resolve().parent / "cache"
    cache.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="download-check-", dir=cache) as temporary:
        target = Path(temporary) / "sample.bin"
        prefix = data[:10013]
        target.with_suffix(".bin.part").write_bytes(prefix)
        digest = hashlib.sha256(data).hexdigest()
        url = f"http://127.0.0.1:{server.server_port}/file"
        fetch_verified(target, url, len(data), digest)
        assert target.read_bytes() == data
        assert requests[0] == len(prefix)
        assert len(prefix) + 128 * 1024 in requests
        before = len(requests)
        fetch_verified(target, url, len(data), digest)
        assert len(requests) == before
        try:
            fetch_verified(target, url, len(data), "0" * 64)
        except RuntimeError:
            pass
        else:
            raise AssertionError("Unexpected publisher hash was accepted")
        print("PASS: resume existing prefix, recover truncated response, verify content, reuse verified file, reject wrong hash")
finally:
    server.shutdown()
    server.server_close()
