"""홈페이지가 잘 열리는지 점검한다. 읽기(GET)만 하고, 홈페이지 설정에 적힌 주소와 그 www, m 주소에만 접속한다.

사용: python site_check.py [경로 ...]              예: python site_check.py 첫화면 nose/deviated.php 모바일:첫화면
     python site_check.py --화면 [경로 ...]        PC의 크롬으로 화면을 그려 그림 파일로 남긴다
     python site_check.py --눌러보기 모바일:첫화면 .btn_gnb 코성형    버튼을 차례로 눌러 본다(보내는 요청은 막음)
     python site_check.py --전체 [경로 ...]        화면을 끝까지 내려 깨진 사진, 스크립트 오류, 전화·카톡 버튼을 본다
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
    if phone:               # 크롬 창은 390px까지 줄지 않아 오른쪽이 잘린 그림이 된다. 휴대폰 흉내로 찍는다
        tab = Tab(True)
        try:
            tab.open(url, wait)
            return tab.shot()
        finally:
            tab.close()
    w, h = PC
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


# ---------- 버튼 눌러 보기 ----------
# 이미 있는 크롬을 원격 조종(DevTools 프로토콜)으로 움직인다. 추가 설치가 필요 없도록 웹소켓도 직접 다룬다.
# 안전 장치: 페이지를 읽는 요청(GET)만 통과시키고 보내는 요청(POST 등)은 모두 막는다. 상담 신청 같은 것이 실제로 들어가지 않는다.
# 제출 버튼은 누르지 않고, 전화 링크는 걸지 않고 눌리는 상태인지만 본다.
import socket, struct, threading, hashlib  # noqa: E402

FIND_JS = r"""
(function(q){
  const vis=e=>{if(!e||!e.getBoundingClientRect)return false;const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width>1&&r.height>1&&s.visibility!=='hidden'&&s.display!=='none'&&+s.opacity>0.05};
  const txt=e=>(e.innerText||e.value||e.getAttribute('aria-label')||e.title||'').trim().replace(/\s+/g,' ');
  let list=[];try{list=[...document.querySelectorAll(q)]}catch(_){}
  if(!list.length){const all=[...document.querySelectorAll('a,button,input[type=button],[onclick],[role=button],label,li,span,div,p,img')];
    list=all.filter(e=>txt(e).includes(q)||(e.alt||'').includes(q));
    list=list.filter(e=>!list.some(o=>o!==e&&e.contains(o)));
    if(!list.length)list=[...document.querySelectorAll('a[href],area[href]')].filter(a=>(a.getAttribute('href')||'').includes(q));}
  const seen=list.filter(vis);if(!list.length)return {found:0};
  const inView=t=>{const r=t.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,p=document.elementFromPoint(x,y);
    return x>=0&&y>=0&&x<=innerWidth&&y<=innerHeight&&!!p&&(t===p||t.contains(p)||p.contains(t))};
  let e=seen.find(inView);
  if(!e)for(const t of seen){t.scrollIntoView({block:'center',inline:'center',behavior:'instant'});if(inView(t)){e=t;break}}
  if(!e){e=seen[0]||list[0];e.scrollIntoView({block:'center',inline:'center',behavior:'instant'})}
  if(e.closest('a'))e=e.closest('a');
  const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,top=document.elementFromPoint(x,y);
  const link=e.closest('a'),form=e.closest('form');
  const desc=t=>t?(t.tagName.toLowerCase()+(t.id?'#'+t.id:'')+(t.className&&typeof t.className==='string'?'.'+t.className.trim().split(/\s+/).slice(0,2).join('.'):'')):'';
  return {found:list.length,shown:seen.length,tag:desc(e),text:txt(e).slice(0,40),href:link?link.getAttribute('href'):'',
    x,y,w:Math.round(r.width),h:Math.round(r.height),visible:vis(e),inside:x>=0&&y>=0&&x<=innerWidth&&y<=innerHeight,
    covered:!!top&&!(e===top||e.contains(top)||top.contains(e)),coveredBy:desc(top),
    submit:!!(e.matches('[type=submit],input[type=image]')||(form&&!(link&&/^(https?:|tel:|sms:|mailto:)/i.test(link.getAttribute('href')||'')))||
      (/상담\s*(요청|신청)|신청\s*하기|접수|예약\s*하기|보내기|전송|등록\s*하기|확인/.test(txt(e))&&!(link&&/^(https?:|tel:|sms:|mailto:)/i.test(link.getAttribute('href')||''))))};
})(%s)
"""
STATE_JS = r"""
(function(){let n=0;if(!document.body)return {url:location.href,shown:0,title:''};for(const e of document.querySelectorAll('body *')){const r=e.getBoundingClientRect();
  if(r.width>1&&r.height>1&&r.bottom>0&&r.top<innerHeight&&getComputedStyle(e).visibility!=='hidden')n++}
  return {url:location.href,shown:n,scroll:scrollY,title:document.title}})()
"""


class Tab:
    """헤드리스 크롬 탭 하나. 보내는 요청은 막는다"""

    def __init__(self, phone):
        exe = browser()
        if not exe:
            raise RuntimeError("이 PC에 크롬이나 엣지가 없어 버튼을 눌러 보지 못했습니다")
        self.tmp = Path(tempfile.mkdtemp(prefix="sitetap_"))
        self.proc = subprocess.Popen([exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
                                      "--remote-debugging-port=0", "--remote-allow-origins=*", f"--user-data-dir={self.tmp / 'profile'}", "about:blank"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace",
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        ws, end = None, time.time() + 30
        while time.time() < end and not ws:
            line = self.proc.stderr.readline()
            m = re.search(r"(ws://127\.0\.0\.1:\d+/devtools/browser/\S+)", line or "")
            ws = m and m.group(1)
            if not line and self.proc.poll() is not None:
                break
        if not ws:
            self.close()
            raise RuntimeError("크롬을 조종하지 못했습니다")
        threading.Thread(target=lambda: [None for _ in self.proc.stderr], daemon=True).start()     # 크롬 기록을 비워 멈추지 않게
        self.sock, self.n, self.blocked, self.loaded, self.phone, self.sid, self.target = self.connect(ws), 0, [], False, phone, None, None
        self.new_page()

    def new_page(self):
        """새 탭을 열고 휴대폰 흉내, 요청 막기를 건다. 앞 탭이 있으면 닫는다(전화 연결 페이지 등에서 멈춘 탭을 버리려고)"""
        old, phone = self.target, self.phone
        self.target = self.call("Target.createTarget", {"url": "about:blank"}, browser_level=True)["targetId"]
        self.sid = self.call("Target.attachToTarget", {"targetId": self.target, "flatten": True}, browser_level=True)["sessionId"]
        if old:
            try:
                self.call("Target.closeTarget", {"targetId": old}, browser_level=True, limit=5)
            except Exception:
                pass
        w, h = PHONE if phone else PC
        self.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": phone})
        if phone:
            self.call("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 5})
        self.call("Network.setUserAgentOverride", {"userAgent": PHONE_UA if phone else PC_UA})
        self.call("Fetch.enable", {"patterns": [{"urlPattern": "*"}]})
        self.call("Page.enable")
        self.call("Page.setInterceptFileChooserDialog", {"enabled": True})
        self.call("Page.addScriptToEvaluateOnNewDocument", {"source": "window.alert=window.confirm=window.prompt=function(){return false};"})

    # 웹소켓
    def connect(self, url):
        hostport, path = url[5:].split("/", 1)
        host, port = hostport.split(":")
        s = socket.create_connection((host, int(port)), timeout=60)
        key = base64.b64encode(os.urandom(16)).decode()
        s.sendall((f"GET /{path} HTTP/1.1\r\nHost: {hostport}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                   f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = s.recv(4096)
            if not chunk:
                raise RuntimeError("크롬 연결이 끊겼습니다")
            head += chunk
        self.buf = head.split(b"\r\n\r\n", 1)[1]
        return s

    def frame(self):
        """버퍼에 완성된 프레임이 있으면 (첫 바이트, 내용)을 꺼낸다. 없으면 None. 대기 시간이 끝나도 받던 내용을 잃지 않는다"""
        b = self.buf
        if len(b) < 2:
            return None
        size, at = b[1] & 0x7F, 2
        if size == 126:
            if len(b) < 4:
                return None
            size, at = struct.unpack(">H", b[2:4])[0], 4
        elif size == 127:
            if len(b) < 10:
                return None
            size, at = struct.unpack(">Q", b[2:10])[0], 10
        if len(b) < at + size:
            return None
        self.buf = b[at + size:]
        return b[0], b[at:at + size]

    def recv(self):
        while True:
            got = self.frame()
            if got is None:
                chunk = self.sock.recv(1 << 20)
                if not chunk:
                    raise RuntimeError("크롬 연결이 끊겼습니다")
                self.buf += chunk
                continue
            b1, part = got
            op = b1 & 0x0F
            if op == 8:
                raise RuntimeError("크롬 연결이 끊겼습니다")
            if op in (0, 1, 2):
                self.part = (getattr(self, "part", b"") if op == 0 else b"") + part
                if b1 & 0x80:
                    data, self.part = self.part, b""
                    return json.loads(data.decode("utf-8"))

    def send(self, obj):
        raw = json.dumps(obj).encode("utf-8")
        mask = os.urandom(4)
        head = bytes([0x81]) + (bytes([0x80 | len(raw)]) if len(raw) < 126 else
                                bytes([0x80 | 126]) + struct.pack(">H", len(raw)) if len(raw) < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", len(raw)))
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(raw)))

    def event(self, msg):
        m, p = msg.get("method"), msg.get("params") or {}
        if m == "Fetch.requestPaused":       # 읽기만 통과시킨다
            if p["request"]["method"] in ("GET", "HEAD", "OPTIONS"):
                self.send({"id": -1, "method": "Fetch.continueRequest", "params": {"requestId": p["requestId"]}, "sessionId": self.sid})
            else:
                self.blocked.append(f"{p['request']['method']} {p['request']['url'][:80]}")
                self.send({"id": -1, "method": "Fetch.failRequest", "params": {"requestId": p["requestId"], "errorReason": "BlockedByClient"},
                           "sessionId": self.sid})
        elif m == "Page.loadEventFired":
            self.loaded = True
        elif m == "Page.javascriptDialogOpening":
            self.send({"id": -1, "method": "Page.handleJavaScriptDialog", "params": {"accept": False}, "sessionId": self.sid})

    def call(self, method, params=None, browser_level=False, limit=30):
        self.n += 1
        msg = {"id": self.n, "method": method, "params": params or {}}
        if not browser_level:
            msg["sessionId"] = self.sid
        self.send(msg)
        end = time.time() + limit
        self.sock.settimeout(1)
        try:
            while time.time() < end:
                try:
                    got = self.recv()
                except (socket.timeout, TimeoutError):
                    continue
                if got.get("id") == self.n:
                    if "error" in got:
                        raise RuntimeError(got["error"].get("message", "크롬 오류"))
                    return got.get("result") or {}
                if "method" in got and got.get("sessionId") in (None, self.sid):
                    self.event(got)
        finally:
            self.sock.settimeout(60)
        raise RuntimeError(f"크롬이 응답하지 않습니다 ({method})")

    def idle(self, sec):
        """sec초 동안 페이지가 움직이게 두면서 들어오는 요청을 처리한다"""
        end = time.time() + sec
        self.sock.settimeout(0.3)
        try:
            while time.time() < end:
                try:
                    got = self.recv()
                except (socket.timeout, TimeoutError):
                    continue
                if "method" in got and got.get("sessionId") in (None, self.sid):
                    self.event(got)
        finally:
            self.sock.settimeout(60)

    def js(self, expr):
        r = self.call("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
        return (r.get("result") or {}).get("value")

    def open(self, url, wait):
        self.loaded = False
        self.call("Page.navigate", {"url": url})
        end = time.time() + 25
        while not self.loaded and time.time() < end:
            self.idle(0.5)
        self.idle(wait)

    def shot(self):
        return base64.b64decode(self.call("Page.captureScreenshot", {"format": "png"}, limit=60)["data"])

    def tap(self, x, y):
        if self.phone:
            pt = [{"x": x, "y": y}]
            self.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": pt})
            self.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        else:
            for t in ("mouseMoved", "mousePressed", "mouseReleased"):
                self.call("Input.dispatchMouseEvent", {"type": t, "x": x, "y": y, "button": "left", "clickCount": 1})

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass
        try:
            self.proc.kill()
            self.proc.wait(10)
        except Exception:
            pass
        shutil.rmtree(self.tmp, ignore_errors=True)


POPUP = "[aria-label='닫기'],[aria-label='close' i],.popup-close,.btn_close,.btn-close"     # 첫 화면 팝업 닫기 버튼
AUTO_TAPS = {True: [POPUP, "a[href^='tel:']", "a[href*='kakao']", ".btn_gnb"], False: [POPUP, "a[href^='tel:']", "a[href*='kakao']"]}


def press(page, taps, wait=6, auto=False):
    """(결과 글, [(설명, PNG)]). page의 화면에서 taps를 차례로 눌러 본다. 각 항목은 CSS 선택자나 화면에 보이는 글자"""
    sites = hosts()
    if not sites:
        return "홈페이지 설정이 없어 점검할 수 없습니다.", []
    try:
        url, phone = target(page or "첫화면", sites[0])
    except ValueError as e:
        return str(e), []
    taps = [str(t)[:120] for t in (taps or [])][:8] or (AUTO_TAPS[phone] if auto else [])
    if not taps:
        return "눌러 볼 버튼을 적어 주세요. 예: [\".btn_gnb\", \"코성형\"]", []
    name = ("[휴대폰] " if phone else "") + urllib.parse.unquote(url.split("://", 1)[1])
    lines, pics = [f"{name}를 열고 {wait:g}초 뒤 버튼을 눌러 봄 (보내는 요청은 모두 막음)"], []
    tab, closers = Tab(phone), []      # closers: 팝업을 닫은 버튼. 다른 페이지에 갔다 돌아오면 다시 누른다
    try:
        tab.open(url, wait)
        for q in taps:
            info = tab.js(FIND_JS % json.dumps(q, ensure_ascii=False)) or {}
            if not info.get("found"):
                lines.append("- 닫을 팝업이 없음" if q == POPUP else f"- '{q}': 화면에서 찾지 못함")
                continue
            what = f"- '{'팝업 닫기' if q == POPUP else q}' → {info['tag']}" + (f" '{info['text']}'" if info.get("text") else "") + (f" ({info['found']}개 중 첫 번째)" if info["found"] > 1 else "")
            problem = ("화면에 보이지 않음" if not info["visible"] else "화면 밖에 있음" if not info["inside"] else
                       f"다른 요소({info['coveredBy']})에 가려 눌리지 않음" if info["covered"] else
                       f"너무 작음({info['w']}x{info['h']}px)" if min(info["w"], info["h"]) < 20 else "")
            href = info.get("href") or ""
            small = problem.startswith("너무 작음")
            if href.lower().startswith(("tel:", "sms:", "mailto:")):     # PC 크롬은 전화 앱을 찾다 멈추므로 누르는 대신 눌리는 상태인지 본다
                lines.append(f"{what}: {href} 링크. " + (f"문제: {problem}" if problem and not small else
                             "가려지지 않고 눌리는 상태. 휴대폰에서 누르면 이 번호로 전화(문자) 앱이 열린다" + (f". 참고: {problem}" if small else "")))
                continue
            if info.get("submit"):
                lines.append(f"{what}: 상담·신청 양식 버튼이라 누르지 않음. " + (f"문제: {problem}" if problem else "눌리는 상태"))
                continue
            if problem and not small:
                lines.append(f"{what}: 문제: {problem}. 누르지 않음")
                continue
            before = tab.js(STATE_JS) or {}
            tab.loaded = False
            tab.tap(info["x"], info["y"])
            tab.idle(1.5)
            after = tab.js(STATE_JS) or {}
            moved = after.get("url") and after["url"].split("#")[0] != (before.get("url") or "").split("#")[0]      # #만 바뀐 것은 같은 페이지
            if moved:
                end = time.time() + 15
                while not tab.loaded and time.time() < end:
                    tab.idle(0.5)
                tab.idle(1)
                after = tab.js(STATE_JS) or after
                res = (f"다른 페이지로 이동함: {urllib.parse.unquote(after['url'].split('?_gl=')[0])[:150]}"
                       + (f" (제목: {after['title'][:50]})" if after.get("title") else " (제목 없음)"))
            else:
                d = (after.get("shown") or 0) - (before.get("shown") or 0)
                if d < -3:
                    closers.append(q)
                res = (f"눌렀더니 화면에 요소 {d}개가 새로 나타남(메뉴나 창이 열린 것으로 보임)" if d > 3 else
                       f"눌렀더니 화면에서 요소 {-d}개가 사라짐(닫힘)" if d < -3 else
                       "눌렀지만 화면에 뚜렷한 변화가 없음(스크롤만 됐거나 반응 없음)")
            lines.append(f"{what}: {res}" + (f". 참고: {problem}" if problem else ""))
            if len(pics) < MAX_SHOTS:
                pics.append((f"'{q}'를 누른 뒤 화면", tab.shot()))
            if moved and q != taps[-1]:        # 다음 버튼은 처음 페이지에서 누른다
                tab.new_page()
                tab.open(before.get("url") or url, min(wait, 4))
                for c in closers:
                    again = tab.js(FIND_JS % json.dumps(c, ensure_ascii=False)) or {}
                    if again.get("visible") and again.get("inside") and not again.get("covered"):
                        tab.tap(again["x"], again["y"])
                        tab.idle(1)
                lines.append("  (처음 페이지로 돌아와 이어서 누름" + (", 팝업을 다시 닫음)" if closers else ")"))
        if tab.blocked:
            lines.append(f"막은 보내기 요청 {len(tab.blocked)}개(대부분 방문 통계·광고 집계라 홈페이지 동작에는 영향 없음): "
                         + "; ".join(dict.fromkeys(b.split("?")[0] for b in tab.blocked))[:300])
    except Exception as e:
        lines.append(f"버튼 눌러 보기를 마치지 못했습니다: {e}")
    finally:
        tab.close()
    lines.append("버튼은 이 PC의 크롬으로 눌러 본 결과다. 실제 휴대폰 기종에 따라 다를 수 있다.")
    return "\n".join(lines), pics


# ---------- 화면을 끝까지 내려 보는 점검 ----------
# 올리기 전과 뒤에 똑같이 보고 견준다. 원래 있던 문제는 탓하지 않고, 새로 생긴 문제만 고른다.
SCAN_JS = r"""
(async function(){
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),own=h=>h===SITE||h.endsWith('.'+SITE);
  const shown=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>1&&r.height>1&&s.visibility!=='hidden'&&s.display!=='none'};
  const out={popup:[]};
  for(const e of document.querySelectorAll(POPUP)){if(!shown(e))continue;const r=e.getBoundingClientRect();
    if(getComputedStyle(e.offsetParent||e).position==='static')continue;
    if(r.right>innerWidth+8||r.left<-8)out.popup.push((e.id?'#'+e.id:'')+'.'+(e.className||e.tagName));
    if(!(e.closest('a')&&/^http/i.test(e.closest('a').getAttribute('href')||'')))try{e.click()}catch(_){}}
  for(const i of document.images)i.loading='eager';
  for(let y=0,n=0;y<document.documentElement.scrollHeight&&n<80;y+=innerHeight*.9,n++){scrollTo(0,y);await wait(120)}
  for(const i of document.images)i.loading='eager';
  const end=Date.now()+15000;while(Date.now()<end&&[...document.images].some(i=>i.getAttribute('src')&&!i.complete))await wait(300);
  const imgs=[...document.images].filter(i=>i.getAttribute('src'));
  out.images=imgs.length;out.slow=imgs.filter(i=>!i.complete).length;
  out.broken=[...new Set(imgs.filter(i=>i.complete&&!i.naturalWidth).map(i=>i.currentSrc||i.src))];
  const press=q=>{let n=0,ok=0;for(const e of document.querySelectorAll(q)){n++;if(ok||!shown(e))continue;
    e.scrollIntoView({block:'center',inline:'center',behavior:'instant'});const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,
    t=document.elementFromPoint(x,y);if(t&&(e===t||e.contains(t)||t.contains(e)&&t.closest('a')===e))ok++}return {all:n,ok}};
  out.tel=press("a[href^='tel:'],area[href^='tel:'],a[href*='/link/phone']");
  out.kakao=press("a[href*='/kakao.php'],a[href*='pf.kakao'],a[href*='open.kakao'],area[href*='kakao']");
  out.forms=[...document.forms].map(f=>({action:f.getAttribute('action')||'',names:[...new Set([...f.elements].map(e=>e.name).filter(Boolean))].sort()})).filter(f=>f.names.length);
  out.php=(document.body&&document.body.innerText.match(/(Fatal error|Parse error|Warning|Notice): .{0,80}/)||[''])[0];
  out.title=document.title;out.size=(document.body&&document.body.innerHTML.length)||0;out.url=location.href;return out})()
"""


class Scan(Tab):
    """화면을 그리는 동안 난 스크립트 오류와 못 받은 파일을 모은다. 동영상은 전송량을 아끼려고 받지 않는다"""

    def new_page(self):
        self.errors, self.failed, self.status = set(), set(), {}
        super().new_page()
        self.call("Runtime.enable")
        self.call("Network.enable")

    def event(self, msg):
        m, p = msg.get("method"), msg.get("params") or {}
        if m == "Fetch.requestPaused" and p.get("resourceType") == "Media":
            self.send({"id": -1, "method": "Fetch.failRequest", "params": {"requestId": p["requestId"], "errorReason": "BlockedByClient"}, "sessionId": self.sid})
            return
        if m == "Runtime.exceptionThrown":
            d = p.get("exceptionDetails") or {}
            frames = (d.get("stackTrace") or {}).get("callFrames") or [{}]
            text = ((d.get("exception") or {}).get("description") or d.get("text") or "").split("\n")[0][:140]
            self.errors.add((d.get("url") or frames[0].get("url") or "", text))
        elif m == "Network.responseReceived":
            r = p.get("response") or {}
            if p.get("type") == "Document":
                self.status.setdefault(r.get("url", "").split("#")[0], r.get("status"))
            elif r.get("status", 0) >= 400 and p.get("type") in ("Image", "Script", "Stylesheet", "Font"):
                self.failed.add(r.get("url", ""))
        super().event(msg)


def scan(page, wait=3):
    """한 페이지를 끝까지 내려 본 결과. 도구가 실패하면 {"error": 이유}"""
    sites = hosts()
    if not sites:
        return {"error": "홈페이지 설정이 없음"}
    tab = None
    try:
        url, phone = target(page, sites[0])
        tab = Scan(phone)
        tab.open(url, wait)
        out = tab.js(SCAN_JS.replace("SITE", json.dumps(sites[0])).replace("POPUP", json.dumps(POPUP)))
        if not isinstance(out, dict):
            return {"error": "화면을 읽지 못함"}
        tab.idle(0.5)
        mine = lambda u: re.fullmatch(rf"(www\.|m\.)?{re.escape(sites[0])}", urllib.parse.urlsplit(u).hostname or "", re.I)
        clean = lambda u: u.split("?")[0].split("#")[0]
        out["code"] = tab.status.get(url) or next(iter(tab.status.values()), 0)
        out["broken"] = sorted({clean(u) for u in out["broken"]} | {clean(u) for u in tab.failed if mine(u)})
        out["errors"] = sorted({t for u, t in tab.errors if mine(u)})
        return out
    except Exception as e:
        return {"error": str(e)[:150] or type(e).__name__}
    finally:
        if tab:
            tab.close()


def scan_all(pages):
    """{페이지: 결과}. 크롬을 세 개까지 함께 띄운다"""
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(3) as pool:
        return dict(zip(pages, pool.map(scan, pages)))


def scan_diff(before, after):
    """올린 뒤 새로 생긴 문제들. 되돌려야 할 만한 것만 고른다"""
    if "error" in before or "error" in after:
        return []
    was_ok = before.get("code") == 200
    if was_ok and after.get("code") != 200:
        return [f"페이지가 열리지 않음(상태 {after.get('code')})"]
    out = [f"안 보이는 사진·파일 {u}" for u in after["broken"] if u not in before["broken"]]
    out += [f"스크립트 오류 {t}" for t in after["errors"] if t not in before["errors"]]
    for key, name in (("tel", "전화 버튼"), ("kakao", "카톡 버튼")):
        if before[key]["all"] and not after[key]["all"]:
            out.append(f"{name}이 사라짐")
        elif before[key]["ok"] and not after[key]["ok"]:
            out.append(f"{name}이 눌리지 않음(가려졌거나 안 보임)")
    if after["php"] and not before["php"]:
        out.append(f"PHP 오류 문구 {after['php'][:80]}")
    here, there = (urllib.parse.urlsplit(x["url"]).hostname for x in (before, after))
    if here != there:
        out.append(f"이동하는 곳이 달라짐({here} → {there})")
    if len(after["forms"]) < len(before["forms"]):
        out.append("상담·입력 양식이 사라짐")
    if was_ok and before["size"] > 2000 and after["size"] < before["size"] * 0.3:
        out.append("화면 내용이 대부분 사라짐")
    out += [f"팝업 닫기 버튼이 화면 밖으로 나감 {x}" for x in after["popup"] if x not in before["popup"]]
    return out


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
PRESS = {"name": "site_press",
         "description": "사용자의 실제 홈페이지를 PC의 크롬으로 열어 버튼을 차례로 눌러 보고, 눌렀을 때 메뉴가 열리는지, 다른 페이지로 가는지, "
                        "가려져서 안 눌리는지를 알려 주고 누른 뒤 화면 그림을 돌려준다. 안전을 위해 보내는 요청(상담 신청 등 POST)은 모두 막고, "
                        "상담·신청 양식 버튼은 누르지 않고 입력란에 글자도 넣지 않는다. 카톡 등 다른 페이지로 가는 링크는 눌러서 넘어가는지 보고, 전화번호(tel:) 링크는 번호와 눌리는 상태를 본다. 같은 홈페이지 주소에서 시작한다.",
         "inputSchema": {"type": "object", "properties": {
             "page": {"type": "string", "description": "열 페이지. 예: \"모바일:첫화면\", \"첫화면\", \"mobile/nose/a.php\""},
             "taps": {"type": "array", "items": {"type": "string"}, "maxItems": 8,
                      "description": "차례로 누를 것. CSS 선택자(\".btn_gnb\", \"a[href^='tel:']\")나 화면에 보이는 글자(\"코성형\"). "
                                     "비우면 메뉴 버튼(.btn_gnb)과 전화 링크를 알아서 본다"},
             "wait_seconds": {"type": "number", "description": "페이지를 연 뒤 누르기 전에 기다릴 초(기본 6, 최대 15)"}}, "required": ["page"]}}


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
            out = {"result": {"tools": [TOOL, PRESS]}}
        elif method == "tools/call" and (msg.get("params") or {}).get("name") == PRESS["name"]:
            a = msg["params"].get("arguments") or {}
            try:
                wait = min(15.0, max(0.0, float(a.get("wait_seconds") or 6)))
            except (TypeError, ValueError):
                wait = 6.0
            taps = a.get("taps") or []
            text, pics = press(str(a.get("page") or "첫화면"), taps if isinstance(taps, list) else [taps], wait, auto=True)
            content = [{"type": "text", "text": text}]
            for label, png in pics:
                content += [{"type": "text", "text": label}, {"type": "image", "data": base64.b64encode(png).decode("ascii"), "mimeType": "image/png"}]
            out = {"result": {"content": content, "isError": False}}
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
    if args[:1] == ["--눌러보기"]:          # python site_check.py --눌러보기 모바일:첫화면 .btn_gnb 코성형
        text, pics = press(args[1] if len(args) > 1 else "첫화면", args[2:], auto=True)
        print(text)
        for i, (label, png) in enumerate(pics, 1):
            f = Path(tempfile.gettempdir()) / f"홈페이지눌러보기_{i}.png"
            f.write_bytes(png)
            print(f"{label}: {f}")
        sys.exit(0)
    if args[:1] == ["--전체"]:              # python site_check.py --전체 모바일:첫화면   화면을 끝까지 내려 깨진 사진과 오류를 찾는다
        print(json.dumps(scan_all(args[1:] or ["첫화면", "모바일:첫화면"]), ensure_ascii=False, indent=1))
        sys.exit(0)
    draw = "--화면" in args
    text, bad, pics = check([x for x in args if x != "--화면"], MAX_SHOTS if draw else 0)
    print(text)
    for i, (label, png) in enumerate(pics, 1):
        f = Path(tempfile.gettempdir()) / f"홈페이지점검_{i}.png"
        f.write_bytes(png)
        print(f"{label}: {f}")
    sys.exit(0 if bad == 0 else 1 if bad < 0 else 2)
