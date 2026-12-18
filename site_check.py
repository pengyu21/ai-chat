"""홈페이지가 잘 열리는지 점검한다. 읽기(GET)만 하고, 홈페이지 설정에 적힌 주소에만 접속한다.

사용: python site_check.py [경로 ...]      예: python site_check.py 첫화면 nose/deviated.php mobile/
     python site_check.py --mcp             AI에게 붙이는 전용 도구(MCP)로 실행한다
경로를 주지 않으면 첫 화면(/)만 본다. AI가 고칠 수 없는 프로그램 폴더에 둔다.
"""
import json, os, re, ssl, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("AICHAT_DATA", BASE / "data"))
ERRORS = re.compile(r"(Fatal error|Parse error|Warning|Notice|Deprecated|Uncaught [A-Za-z]+)</b>?:|"
                    r"\b(Fatal error|Parse error|syntax error, unexpected)\b|Warning: [a-z_]+\(\)", re.I)
MAX_PATHS = 20


def hosts():
    """홈페이지 설정에 적힌 주소들. 비밀번호는 읽지 않는다"""
    out = []
    for f in (DATA / "site").glob("*/config.json"):
        try:
            h = json.loads(f.read_text(encoding="utf-8")).get("host", "")
        except (OSError, ValueError):
            continue
        h = re.sub(r"^(ftps?://)?(ftp\.)?", "", h.strip().lower()).split("/")[0].split(":")[0]
        if re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", h) and h not in out:
            out.append(h)
    return out


def clean(path):
    path = path.strip().replace("\\", "/")
    if path in ("", ".", "첫화면"):
        return "/"
    git = re.match(r"^[A-Za-z]:/.*?/Git(/.*)?$", path)        # Git Bash가 /로 시작하는 경로를 바꿔 넘긴 것
    if git:
        path = git.group(1) or "/"
    if re.match(r"^[a-z]+://", path, re.I) or ".." in path.split("/") or re.search(r"[\s\x00-\x1f]", path):
        raise ValueError("경로만 적어 주세요. 예: 첫화면, nose/deviated.php")
    return urllib.parse.quote("/" + path.lstrip("/"), safe="/?=&%#:;,+-_.~")


def look(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (site check)"})
    t = time.time()
    try:
        with urllib.request.urlopen(req, timeout=20, context=ssl.create_default_context()) as r:
            code, final, body = r.status, r.geturl(), r.read(3_000_000)
    except urllib.error.HTTPError as e:
        code, final, body = e.code, url, e.read(300_000)
    except (urllib.error.URLError, OSError) as e:
        return f"열리지 않음: {getattr(e, 'reason', e)}"
    ms = int((time.time() - t) * 1000)
    for enc in ("utf-8", "cp949"):
        try:
            text = body.decode(enc)
            break
        except UnicodeDecodeError:
            text = body.decode("utf-8", "replace")
    title = re.search(r"<title[^>]*>(.*?)</title>", text, re.I | re.S)
    title = re.sub(r"\s+", " ", title.group(1)).strip()[:80] if title else "(제목 없음)"
    errs = sorted({m.group(0)[:60] for m in ERRORS.finditer(text)})[:5]
    line = f"{code} {'정상' if code == 200 else '확인 필요'} | {ms}ms | {len(body):,}바이트 | 제목: {title}"
    if final != url:
        line += f" | 이동한 주소: {final}"
    if errs:
        line += " | PHP 오류 문구: " + ", ".join(errs)
    elif code == 200 and len(body) < 200:
        line += " | 내용이 거의 없음"
    return line


def check(args):
    """(결과 글, 확인이 필요한 페이지 수). 점검할 수 없으면 수는 -1"""
    sites = hosts()
    if not sites:
        return "홈페이지 설정이 없어 점검할 수 없습니다.", -1
    host = sites[0]
    try:
        paths = [clean(str(p)) for p in (args or ["/"])][:MAX_PATHS]
    except ValueError as e:
        return str(e), -1
    lines, bad = [], 0
    for p in paths:
        res = look(f"https://{host}{p}")
        if res.startswith("열리지 않음") and "SSL" in res.upper():
            res = look(f"http://{host}{p}") + " (https가 안 돼 http로 봄)"
        bad += not res.startswith("200 정상") or "PHP 오류" in res
        lines.append(f"{urllib.parse.unquote(p)}: {res}")
    lines.append("모두 정상" if not bad else f"확인이 필요한 페이지 {bad}개")
    return "\n".join(lines), bad


# ---------- AI에게 붙이는 전용 도구(MCP) ----------
# 명령 실행 권한 없이 이 점검 하나만 쓰게 한다. 표준 입출력으로 한 줄에 JSON 하나씩 주고받는다
TOOL = {"name": "site_check",
        "description": "사용자의 실제 홈페이지가 잘 열리는지 점검한다. 홈페이지 설정에 적힌 주소에만 GET으로 접속해 "
                       "페이지마다 HTTP 상태, 응답 시간, 크기, 제목, PHP 오류 문구를 알려 준다. 서버의 파일은 바꾸지 않는다.",
        "inputSchema": {"type": "object", "properties": {"paths": {"type": "array", "items": {"type": "string"}, "maxItems": MAX_PATHS,
                        "description": "점검할 경로. 예: [\"첫화면\", \"nose/deviated.php\", \"mobile/\"]"}}}}


def serve():
    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        mid, method = msg.get("id"), msg.get("method", "")
        if mid is None:         # 알림에는 답하지 않는다
            continue
        if method == "initialize":
            out = {"result": {"protocolVersion": (msg.get("params") or {}).get("protocolVersion", "2024-11-05"),
                              "capabilities": {"tools": {}}, "serverInfo": {"name": "site", "version": "1"}}}
        elif method == "tools/list":
            out = {"result": {"tools": [TOOL]}}
        elif method == "tools/call" and (msg.get("params") or {}).get("name") == TOOL["name"]:
            paths = ((msg["params"].get("arguments") or {}).get("paths")) or []
            text, bad = check(paths if isinstance(paths, list) else [paths])
            out = {"result": {"content": [{"type": "text", "text": text}], "isError": bad < 0}}
        elif method == "ping":
            out = {"result": {}}
        else:
            out = {"error": {"code": -32601, "message": "없는 기능입니다"}}
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": mid, **out}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    if sys.argv[1:] == ["--mcp"]:
        serve()
        sys.exit(0)
    text, bad = check(sys.argv[1:])
    print(text)
    sys.exit(0 if bad == 0 else 1 if bad < 0 else 2)
