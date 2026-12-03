import json
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class Links(HTMLParser):
    result = None
    needle = ""

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if tag == "a" and key == "href" and self.needle in value:
                self.result = value


records = []
for package in ["torch", "torchaudio"]:
    parser = Links()
    parser.needle = f"{package}-2.7.1%2Bcu126-cp312-cp312-win_amd64.whl"
    with urllib.request.urlopen(f"https://download.pytorch.org/whl/cu126/{package}/", timeout=30) as response:
        while not parser.result:
            block = response.read(4096)
            if not block:
                break
            parser.feed(block.decode())
    if not parser.result:
        raise RuntimeError(f"Official wheel not found: {package}")
    records.append({"package": package, "url": parser.result})
    print(package, parser.result, flush=True)
(ROOT / "torch-wheels.json").write_text(json.dumps(records, indent=2), encoding="utf-8")
