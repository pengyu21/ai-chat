"""홈페이지가 잘 열리는지 점검한다. 읽기(GET)만 하고, 홈페이지 설정에 적힌 주소와 그 www, m 주소에만 접속한다.

사용: python site_check.py [경로 ...]              예: python site_check.py 첫화면 nose/deviated.php 모바일:첫화면
     python site_check.py --화면 [경로 ...]        PC의 크롬으로 화면을 그려 그림 파일로 남긴다
     python site_check.py --mcp                     AI에게 붙이는 전용 도구(MCP)로 실행한다
경로 적는 법
  첫화면, nose/deviated.php          PC 홈페이지(byulstar.com)
  모바일:첫화면, 모바일:nose/a.php    모바일 홈페이지(m.byulstar.com). 휴대폰인 척 접속한다
  mobile/nose/a.php                  서버의 mobile 폴더 파일. m 주소로 바꿔 휴대폰인 척 접속한다
  https://m.byulstar.com/a.php       주소를 그대로 써도 된다. 같은 홈페이지의 주소만 받는다
AI가 고칠 수 없는 프로그램 폴더에 둔다.
"""
import base64, json, os, re, shutil, ssl, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("AICHAT_DATA", BASE / "data"))
ERRORS = re.compile(r"(Fatal error|Parse error|Warning|Notice|Deprecated|Uncaught [A-Za-z]+)</b>?:|"
                    r"\b(Fatal error|Parse error|syntax error, unexpected)\b|Warning: [a-z_]+\(\)", re.I)
MAX_PATHS = 20
MAX_SHOTS = 3
PC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 (site check)"
PHONE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
            "Version/17.0 Mobile/15E148 Safari/604.1 (site check)")
PHONE, PC = (390, 844), (1366, 900)


def hosts():
    """홈페이지 설정에 적힌 주소들. 비밀번호는 읽지 않는다"""
    out = []
    for f in (DATA / "site").glob("*/config.json"):
        try:
            h = json.loads(f.read_text(encoding="utf-8")).get("host", "")
        except (OSError, ValueError):
            continue
        h = re.sub(r"^(ftps?://)?(ftp\.|www\.)?", "", h.strip().lower()).split("/")[0].split(":")[0]
        if re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", h) and h not in out:
            out.append(h)
    return out


def target(text, site):
    """(주소, 휴대폰인지). 같은 홈페이지(site, www.site, m.site)가 아니면 ValueError"""
    text = str(text).strip().replace("\\", "/")
    git = re.match(r"^[A-Za-z]:/.*?/Git(/.*)?$", text)        # Git Bash가 /로 시작하는 경로를 바꿔 넘긴 것
    if git:
        text = git.group(1) or "/"
    phone = False
    m = re.match(r"^(모바일|m)\s*:\s*(.*)$", text, re.I)
    if m:
        phone, text = True, m.group(2)
    url = re.match(r"^(?:https?://)?([a-z0-9.-]+\.[a-z]{2,})(/.*)?$", text, re.I)
    host = site
    if url and "." in url.group(1) and not re.search(r"\.(php|html?|js|css)$", url.group(1), re.I):
        host, text = url.group(1).lower(), url.group(2) or "/"
        if host not in (site, "www." + site, "m." + site):
            raise ValueError(f"{site} 홈페이지의 주소만 점검합니다")
        phone = phone or host.startswith("m.")
    elif re.match(r"^[a-z]+://", text, re.I):
        raise ValueError(f"{site} 홈페이지의 주소만 점검합니다")
    if text in ("", ".", "/", "첫화면"):
        text = "/"
    path = "/" + text.lstrip("/")
    if host == site and path.lower().startswith("/mobile/"):      # 서버의 mobile 폴더가 곧 m 주소다
        phone, path = True, path[len("/mobile"):]
    if phone and host == site:
        host = "m." + site
    if ".." in path.split("/") or re.search(r"[\s\x00-\x1f\"'<>]", path):
        raise ValueError("경로만 적어 주세요. 예: 첫화면, nose/deviated.php, 모바일:첫화면")
    return f"https://{host}" + urllib.parse.quote(path, safe="/?=&%#:;,+-_.~"), phone


def look(url, phone):
    req = urllib.request.Request(url, headers={"User-Agent": PHONE_UA if phone else PC_UA})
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
    tel = len(re.findall(r"""href\s*=\s*["']tel:""", text, re.I))
    menu = bool(re.search(r"""id\s*=\s*["']gnb["']|class\s*=\s*["'][^"']*\b(btn_gnb|gnb|menu|hamburger)\b""", text, re.I))
    if code == 200:
        line += f" | 전화 링크 {tel}개 | 메뉴 {'있음' if menu else '못 찾음'}"
    if errs:
        line += " | PHP 오류 문구: " + ", ".join(errs)
    elif code == 200 and len(body) < 200:
        line += " | 내용이 거의 없음"
    return line


def browser():
    for p in (r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
              os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
              r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"):
        if os.path.exists(p):
            return p
    return shutil.which("chrome") or shutil.which("msedge")


def shoot(url, phone, wait=6):
    """화면을 그린 PNG 바이트. wait초 동안 페이지의 시간(가림 화면, 슬라이드 등)을 흘려 보낸 뒤 찍는다"""
    exe = browser()
    if not exe:
        raise RuntimeError("이 PC에 크롬이나 엣지가 없어 화면을 그리지 못했습니다")
    w, h = PHONE if phone else PC
    tmp = Path(tempfile.mkdtemp(prefix="sitecheck_"))
    try:
        png = tmp / "shot.png"
        subprocess.run([exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
                        f"--user-data-dir={tmp / 'profile'}", f"--window-size={w},{h}", "--force-device-scale-factor=1",
                        f"--user-agent={PHONE_UA if phone else PC_UA}", f"--virtual-time-budget={int(wait * 1000)}",
                        f"--screenshot={png}", url], capture_output=True, timeout=90,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if not png.exists():
            raise RuntimeError("화면을 그리지 못했습니다")
        return png.read_bytes()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def check(args, shots=0, wait=6):
    """(결과 글, 확인이 필요한 페이지 수, [(설명, PNG)]). 점검할 수 없으면 수는 -1.
    shots: 앞에서부터 몇 페이지의 화면을 그릴지(최대 3)"""
    sites = hosts()
    if not sites:
        return "홈페이지 설정이 없어 점검할 수 없습니다.", -1, []
    try:
        pages = [target(p, sites[0]) for p in (args or ["첫화면"])][:MAX_PATHS]
    except ValueError as e:
        return str(e), -1, []
    lines, bad, pics = [], 0, []
    for i, (url, phone) in enumerate(pages):
        res = look(url, phone)
        bad += not res.startswith("200 정상") or "PHP 오류" in res
        name = ("[휴대폰] " if phone else "") + urllib.parse.unquote(url.split("://", 1)[1])
        lines.append(f"{name}: {res}")
        if i < min(shots, MAX_SHOTS):
            try:
                pics.append((f"{name} 화면 ({PHONE[0] if phone else PC[0]}px 폭, 열고 {wait}초 뒤)", shoot(url, phone, wait)))
            except Exception as e:
                lines.append(f"  화면 그리기 실패: {e}")
    lines.append("모두 정상" if not bad else f"확인이 필요한 페이지 {bad}개")
    if shots:
        lines.append("화면 그림은 페이지를 열어 그린 첫 화면이다. 버튼을 실제로 눌러 보지는 않는다.")
    return "\n".join(lines), bad, pics


# ---------- AI에게 붙이는 전용 도구(MCP) ----------
# 명령 실행 권한 없이 이 점검 하나만 쓰게 한다. 표준 입출력으로 한 줄에 JSON 하나씩 주고받는다
TOOL = {"name": "site_check",
        "description": "사용자의 실제 홈페이지(PC와 모바일)가 잘 열리는지 점검한다. 같은 홈페이지 주소에만 GET으로 접속해 페이지마다 "
                       "HTTP 상태, 응답 시간, 크기, 제목, 전화 링크 수, 메뉴 유무, PHP 오류 문구를 알려 준다. "
                       "screenshot을 켜면 PC의 크롬으로 화면을 그려 그림으로 돌려준다(휴대폰 크기 390px 또는 PC 1366px). 서버의 파일은 바꾸지 않는다.",
        "inputSchema": {"type": "object", "properties": {
            "paths": {"type": "array", "items": {"type": "string"}, "maxItems": MAX_PATHS,
                      "description": "점검할 경로. PC: \"첫화면\", \"nose/deviated.php\". 모바일: \"모바일:첫화면\", \"모바일:nose/a.php\", "
                                     "또는 서버 파일 경로 \"mobile/nose/a.php\"(m 주소로 바꿔 휴대폰인 척 접속)"},
            "screenshot": {"type": "boolean", "description": "앞의 3개 페이지까지 화면을 그려 그림으로 받는다"},
            "wait_seconds": {"type": "number", "description": "화면을 그리기 전에 기다릴 초(기본 6, 최대 15). 가림 화면이나 팝업이 사라진 뒤를 보려면 늘린다"}}}}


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
                              "capabilities": {"tools": {}}, "serverInfo": {"name": "site", "version": "2"}}}
        elif method == "tools/list":
            out = {"result": {"tools": [TOOL]}}
        elif method == "tools/call" and (msg.get("params") or {}).get("name") == TOOL["name"]:
            a = msg["params"].get("arguments") or {}
            paths = a.get("paths") or []
            try:
                wait = min(15.0, max(0.0, float(a.get("wait_seconds") or 6)))
            except (TypeError, ValueError):
                wait = 6.0
            text, bad, pics = check(paths if isinstance(paths, list) else [paths], MAX_SHOTS if a.get("screenshot") else 0, wait)
            content = [{"type": "text", "text": text}]
            for label, png in pics:
                content += [{"type": "text", "text": label}, {"type": "image", "data": base64.b64encode(png).decode("ascii"), "mimeType": "image/png"}]
            out = {"result": {"content": content, "isError": bad < 0}}
        elif method == "ping":
            out = {"result": {}}
        else:
            out = {"error": {"code": -32601, "message": "없는 기능입니다"}}
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": mid, **out}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    if args == ["--mcp"]:
        serve()
        sys.exit(0)
    draw = "--화면" in args
    text, bad, pics = check([x for x in args if x != "--화면"], MAX_SHOTS if draw else 0)
    print(text)
    for i, (label, png) in enumerate(pics, 1):
        f = Path(tempfile.gettempdir()) / f"홈페이지점검_{i}.png"
        f.write_bytes(png)
        print(f"{label}: {f}")
    sys.exit(0 if bad == 0 else 1 if bad < 0 else 2)
