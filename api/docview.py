# -*- coding: utf-8 -*-
"""
공문 파일 미리보기 (HWP·HWPX·PDF·DOCX·이미지·TXT)
 - 결과는 화면(JS)에 넘길 dict. HTML은 항상 이스케이프/정화 후 격리 iframe(sandbox)에 표시.
 - 미리보기는 '참고용'입니다. 실제 발송본은 문서24 보낸문서함의 원본 문서입니다.
"""
import os
import re
import io
import html
import zlib
import base64
import struct
import zipfile

MAX_BYTES = 40 * 1024 * 1024
IMG_EXT = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
           ".bmp": "image/bmp", ".webp": "image/webp"}


def _b64(b):
    return base64.b64encode(b).decode("ascii")


def _sniff_img(b):
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if b[:3] == b"GIF":
        return "image/gif"
    if b[:2] == b"BM":
        return "image/bmp"
    if b[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    return ""


def _paras_html(paras):
    out = []
    for p in paras:
        p = p.rstrip()
        out.append(f"<p>{html.escape(p) if p.strip() else '&nbsp;'}</p>")
    return "\n".join(out)


def _guess_title(paras, fallback):
    for p in paras:
        t = " ".join(p.split())
        if 4 <= len(t) <= 80 and not re.match(r"^(수신|경유|발신|문서번호|시행|접수|우\s*\d|전화|팩스|http)", t):
            if t.startswith("제목"):
                return re.sub(r"^제목\s*[:：]?\s*", "", t)[:80]
    for p in paras:
        m = re.search(r"제\s*목\s*[:：]?\s*(.+)", p)
        if m:
            return " ".join(m.group(1).split())[:80]
    return fallback


# ───────── HWP (한글 5.0 바이너리) ─────────
def _hwp_records(data):
    pos, n = 0, len(data)
    while pos + 4 <= n:
        hdr = struct.unpack_from("<I", data, pos)[0]
        tag, size = hdr & 0x3FF, (hdr >> 20) & 0xFFF
        pos += 4
        if size == 0xFFF:
            if pos + 4 > n:
                break
            size = struct.unpack_from("<I", data, pos)[0]
            pos += 4
        yield tag, data[pos:pos + size]
        pos += size


_CTRL_EXT = {1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23}  # 8 WCHAR 확장 컨트롤


def _hwp_para_text(raw):
    out, i, n = [], 0, len(raw) // 2
    chars = struct.unpack_from(f"<{n}H", raw[:n * 2])
    while i < n:
        c = chars[i]
        if c < 32:
            if c in (10, 13):
                out.append("\n")
            elif c == 9:
                out.append("\t")
            if c in _CTRL_EXT or c == 9:
                i += 8
                continue
            i += 1
            continue
        out.append(chr(c))
        i += 1
    return "".join(out)


def load_hwp(path):
    import olefile
    ole = olefile.OleFileIO(path)
    res = {"kind": "hwp", "notice": ""}
    try:
        fh = ole.openstream("FileHeader").read()
        flags = struct.unpack_from("<I", fh, 36)[0]
        compressed, encrypted, distrib = flags & 1, flags & 2, flags & 4
        if ole.exists("PrvImage"):
            img = ole.openstream("PrvImage").read()
            mime = _sniff_img(img)
            if mime:
                res["preview_img"] = f"data:{mime};base64,{_b64(img)}"
        paras = []
        if encrypted:
            res["notice"] = "암호가 걸린 HWP라 본문을 읽을 수 없습니다. 첫 페이지 그림만 표시합니다."
        elif distrib:
            res["notice"] = "배포용 HWP라 본문을 읽을 수 없습니다. 요약 텍스트·첫 페이지 그림만 표시합니다."
        else:
            secs = sorted([e for e in ole.listdir() if len(e) == 2 and e[0] == "BodyText"],
                          key=lambda e: int(re.sub(r"\D", "", e[1]) or 0))
            for e in secs:
                data = ole.openstream(e).read()
                if compressed:
                    data = zlib.decompress(data, -15)
                for tag, body in _hwp_records(data):
                    if tag == 67:  # HWPTAG_PARA_TEXT
                        paras.extend(_hwp_para_text(body).split("\n"))
        if not paras and ole.exists("PrvText"):
            paras = ole.openstream("PrvText").read().decode("utf-16-le", "ignore").replace("\r", "").split("\n")
            paras = [re.sub(r"[<>]", " ", p) for p in paras]
        res["paras"] = paras
    finally:
        ole.close()
    return res


# ───────── HWPX (OWPML, zip) ─────────
def load_hwpx(path):
    import xml.etree.ElementTree as ET
    res = {"kind": "hwpx", "notice": ""}
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        total = sum(i.file_size for i in z.infolist())
        if total > 200 * 1024 * 1024:
            raise ValueError("압축 해제 크기가 비정상적으로 큽니다.")
        for cand in ("Preview/PrvImage.png", "Preview/PrvImage.jpg", "Preview/PrvImage.bmp"):
            if cand in names:
                b = z.read(cand)
                res["preview_img"] = f"data:{_sniff_img(b) or 'image/png'};base64,{_b64(b)}"
                break
        secs = sorted([n for n in names if re.match(r"Contents/section\d+\.xml$", n)],
                      key=lambda n: int(re.sub(r"\D", "", n)))
        paras = []
        for s in secs:
            root = ET.fromstring(z.read(s))
            for p in root.iter():
                if p.tag.endswith("}p"):
                    txt = "".join(t.text or "" for t in p.iter() if t.tag.endswith("}t"))
                    paras.append(txt)
        if not paras and "Preview/PrvText.txt" in names:
            paras = z.read("Preview/PrvText.txt").decode("utf-8", "ignore").splitlines()
    res["paras"] = paras
    return res


# ───────── DOCX ─────────
def load_docx(path):
    import mammoth
    with open(path, "rb") as f:
        r = mammoth.convert_to_html(f)
    h = r.value
    # 정화: 스크립트·이벤트 속성·외부 링크 제거 (iframe sandbox와 이중 방어)
    h = re.sub(r"(?is)<\s*(script|iframe|object|embed|style)[^>]*>.*?<\s*/\s*\1\s*>", "", h)
    h = re.sub(r"(?i)\son\w+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", "", h)
    h = re.sub(r"(?i)(href|src)\s*=\s*([\"'])\s*(javascript:|https?:)[^\"']*\2", r'\1="#"', h)
    text = re.sub(r"<[^>]+>", "\n", h)
    paras = [html.unescape(t) for t in text.split("\n") if t.strip()]
    return {"kind": "docx", "html_body": h, "paras": paras, "notice": ""}


def load_txt(path):
    raw = open(path, "rb").read()
    for enc in ("utf-8-sig", "cp949", "utf-16"):
        try:
            t = raw.decode(enc)
            break
        except Exception:
            continue
    else:
        t = raw.decode("utf-8", "ignore")
    return {"kind": "txt", "paras": t.replace("\r", "").split("\n"), "notice": ""}


CSS = """<style>body{font-family:'Malgun Gothic','맑은 고딕',serif;max-width:800px;margin:0 auto;padding:48px 56px;
background:#fff;color:#111;line-height:1.75;font-size:15px}p{margin:0 0 4px;white-space:pre-wrap}
img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 6px}
h1,h2,h3{line-height:1.4}</style>"""


def load(path):
    """파일 → 화면용 dict."""
    size = os.path.getsize(path)
    if size > MAX_BYTES:
        return {"ok": False, "msg": f"파일이 너무 큽니다({size // 1048576}MB). 40MB 이하만 미리볼 수 있습니다."}
    name = os.path.basename(path)
    stem, ext = os.path.splitext(name)
    ext = ext.lower()
    base = {"ok": True, "name": name, "size": size, "ext": ext.lstrip(".")}
    try:
        if ext == ".pdf":
            base.update(kind="pdf", mime="application/pdf", data=_b64(open(path, "rb").read()),
                        title=stem, notice="")
            return base
        if ext in IMG_EXT:
            base.update(kind="image", src=f"data:{IMG_EXT[ext]};base64,{_b64(open(path, 'rb').read())}",
                        title=stem, notice="")
            return base
        if ext == ".hwp":
            r = load_hwp(path)
        elif ext == ".hwpx":
            r = load_hwpx(path)
        elif ext == ".docx":
            r = load_docx(path)
        elif ext in (".txt", ".md", ".csv"):
            r = load_txt(path)
        else:
            return {"ok": False, "msg": f"'{ext}' 형식은 미리보기를 지원하지 않습니다. (HWP·HWPX·PDF·DOCX·이미지·TXT)"}
    except Exception as e:
        return {"ok": False, "msg": f"파일을 읽지 못했습니다: {type(e).__name__} {str(e)[:80]}"}
    paras = r.pop("paras", [])
    body = r.pop("html_body", None) or _paras_html(paras)
    base.update(r)
    base["title"] = _guess_title(paras, stem)
    base["html"] = "<!DOCTYPE html><html><head><meta charset='utf-8'>" + CSS + "</head><body>" + body + "</body></html>"
    base["chars"] = sum(len(p) for p in paras)
    base["paras"] = [p.rstrip() for p in paras[:800]]
    base["summary"] = " ".join(" ".join(paras).split())[:160]
    return base
