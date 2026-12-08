# 공문 파일(HWP·HWPX·DOCX·TXT) 미리보기 — 문서24 웹 콘솔용. 파일은 저장하지 않습니다.
import os, sys, json, base64, tempfile
from http.server import BaseHTTPRequestHandler
import requests
sys.path.insert(0, os.path.dirname(__file__))
import docview as DV

SB_URL = os.environ.get("SB_URL", "")
SB_ANON = os.environ.get("SB_ANON", "")


def key_ok(key):
    if not (SB_URL and SB_ANON and key):
        return False
    try:
        r = requests.post(f"{SB_URL}/rest/v1/rpc/doc24_api", timeout=10,
                          headers={"apikey": SB_ANON, "Authorization": f"Bearer {SB_ANON}", "Content-Type": "application/json"},
                          json={"p_key": key, "p_action": "ping", "p_args": {}})
        return r.status_code == 200
    except Exception:
        return False


class handler(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        out = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(out)

    def do_POST(self):
        try:
            if not key_ok(self.headers.get("X-Doc24-Key", "")):
                return self._send(401, {"ok": False, "msg": "접속키 확인 실패"})
            n = int(self.headers.get("content-length", 0))
            if n > 6_000_000:
                return self._send(413, {"ok": False, "msg": "파일이 너무 큽니다(4MB 이하)."})
            body = json.loads(self.rfile.read(n))
            name = os.path.basename(str(body.get("name", "doc.txt")))[:120] or "doc.txt"
            data = base64.b64decode(body.get("b64", ""))
            with tempfile.TemporaryDirectory() as d:
                p = os.path.join(d, name)
                with open(p, "wb") as f:
                    f.write(data)
                r = DV.load(p)
            r.pop("data", None)
            return self._send(200, r)
        except Exception as e:
            return self._send(500, {"ok": False, "msg": f"미리보기 오류: {type(e).__name__}"})
