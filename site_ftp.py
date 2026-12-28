"""홈페이지 FTP 연결 - 내려받기, 올리기, 되돌리기 (파이썬 기본 기능만 사용)

방 폴더의 '홈페이지_원본'은 서버에서 받은 그대로, '홈페이지'는 AI가 고치는 사본이다.
두 폴더의 차이가 곧 서버에 올릴 내용이다. 접속 정보와 되돌리기 기록은 AI가 쓸 수 없게 방 폴더 밖(data)에 둔다.
"""
import base64, ctypes, ftplib, hashlib, json, os, re, shutil, socket, ssl, time
from collections import Counter
from ctypes import wintypes
from pathlib import Path

ORIG, EDIT, GETTING, SKIPPED = "홈페이지_원본", "홈페이지", "홈페이지_받는중", "홈페이지_건너뛴목록.txt"
BEFORE = "홈페이지_올리기전"      # 올리기 직전 서버 내용의 사본(올린 날짜별). AI가 비교할 때 본다
CODE = {".php", ".html", ".htm", ".inc", ".tpl", ".css", ".js", ".txt", ".xml"}
# 환자 자료나 관리자 기능이 있을 수 있어 받지 않는 폴더
SKIP_DIRS = {"data", "upload", "uploads", "upfile", "upfiles", "file", "files", "attach", "log", "logs", "session",
             "sessions", "tmp", "temp", "cache", "backup", "bak", ".git", "node_modules", "admin", "adm",
             "administrator", "manager", "wp-admin", "wp-includes", "phpmyadmin"}
# 홈페이지 화면과 상관없거나 옛 사본으로 보이는 폴더. 받을지 물어볼 때 처음에는 꺼 둔다
EXTRA = re.compile(r"^\.|^_|^\d{6,8}|\d{6,8}$|mysql|backup|^bak|^old|_old$|^admin|^wp$|elfinder|-master$|popbill|^up$|_up$|thumb?nail|^attend$|^fonts?$", re.I)
JUNK = {"desktop.ini", "thumbs.db"}
MAX_SIZE = 1024 * 1024
SECRET = re.compile(rb"""(?i)(mysqli?_p?connect\s*\(|new\s+mysqli\s*\(|new\s+PDO\s*\(|(pass|passwd|password|pwd|secret|api_?key)\w*['"]?\]?\s*(=>|=|,|:)\s*['"][^'"]{3,}['"])""")
BAD_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f\ufffd]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)', re.I)
BOM = b"\xef\xbb\xbf"


class Stop(ValueError):
    """사용자에게 그대로 보여 줄 이유로 멈춘다"""


class Missing(Exception):
    """서버에 없거나 권한이 없음 (550)"""


class BadCert(Stop):
    def __init__(self, mark):
        super().__init__("서버의 보안 인증서를 확인할 수 없습니다. 호스팅 업체가 공용 인증서를 쓰면 흔한 일입니다. "
                         "FileZilla에서 이 서버를 믿고 접속해 왔다면 아래 버튼으로 계속할 수 있습니다.")
        self.mark = mark


# ---------- 비밀번호 보관 ----------
class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.c_void_p)]


def dpapi(raw, lock):
    """윈도우 암호화. 이 PC의 이 윈도우 사용자만 풀 수 있다"""
    buf, out = ctypes.create_string_buffer(raw, len(raw)), Blob()
    src = Blob(len(raw), ctypes.cast(buf, ctypes.c_void_p))
    lib = ctypes.WinDLL("crypt32")
    fn = lib.CryptProtectData if lock else lib.CryptUnprotectData
    if not fn(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(out)):
        raise Stop("저장된 비밀번호를 읽거나 쓰지 못했습니다. 접속 설정에서 비밀번호를 다시 입력해 주세요")
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        ctypes.WinDLL("kernel32").LocalFree(ctypes.c_void_p(out.data))


def hide(text):
    return base64.b64encode(dpapi(text.encode("utf-8"), True)).decode("ascii")


def unhide(text):
    return dpapi(base64.b64decode(text), False).decode("utf-8")


# ---------- 글자 방식 ----------
def is_utf8(b):
    try:
        b.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def for_edit(b):
    """EUC-KR 파일은 AI가 읽고 고칠 수 있게 UTF-8로 바꾼다. 똑같이 되돌릴 수 없는 파일은 그대로 둔다"""
    if is_utf8(b):
        return b
    try:
        text = b.decode("cp949")
        return text.encode("utf-8") if text.encode("cp949") == b else b
    except UnicodeError:
        return b


def for_server(new, orig, rel=""):
    """고친 사본을 서버의 원래 글자 방식으로 되돌린다"""
    if new.startswith(BOM) and not (orig or b"").startswith(BOM):   # PHP 오류를 일으키는 머리표
        new = new[len(BOM):]
    if orig is None or is_utf8(orig) or not is_utf8(new):
        return new
    try:
        return new.decode("utf-8").encode("cp949")
    except UnicodeEncodeError as e:
        raise Stop(f"{rel}은 EUC-KR 방식의 파일이라 '{e.object[e.start:e.end]}' 글자를 쓸 수 없습니다. "
                   "그 글자를 바꿔 달라고 채팅방에 부탁해 주세요")


# ---------- 방 폴더 ----------
def edits(folder):
    """원본과 달라진 파일: [(경로, 고친 내용, 원본 내용)]"""
    base, orig = folder / EDIT, folder / ORIG
    if not base.is_dir() or not orig.is_dir():
        return []
    times, found = stamps(orig), []
    for rel, at in sorted(stamps(base).items()):
        if rel.rpartition("/")[2].lower() in JUNK or times.get(rel) == at:     # 고치면 시각이 바뀌므로, 같으면 읽지 않고 넘어간다
            continue
        f, o = base / rel, orig / rel
        new, old = f.read_bytes(), o.read_bytes() if rel in times else None
        if old is None or new != for_edit(old):
            found.append((rel, new, old))
        elif f.stat().st_mtime_ns == at:        # 내용이 같으면 시각도 맞춰 다음부터 읽지 않게 한다
            os.utime(f, ns=(times[rel], times[rel]))
    return found


def stamps(folder):
    """{경로: 고친 시각}. 폴더 밖을 가리키는 연결은 따라가지 않는다"""
    out, queue = {}, [("", str(folder))]
    while queue:
        rel, path = queue.pop()
        with os.scandir(path) as rows:
            for e in rows:
                if e.is_symlink() or e.is_junction():
                    continue
                if e.is_dir():
                    queue.append((f"{rel}{e.name}/", e.path))
                else:
                    out[rel + e.name] = e.stat().st_mtime_ns
    return out


def save_twin(root, rel, data):
    """원본과 사본을 같은 시각으로 저장한다"""
    save(root / ORIG / rel, data)
    save(root / EDIT / rel, for_edit(data))
    at = (root / ORIG / rel).stat().st_mtime_ns
    os.utime(root / EDIT / rel, ns=(at, at))


def reset(folder):
    """고친 내용을 버리고 원본에서 사본을 다시 만든다"""
    if not (folder / ORIG).is_dir():
        raise Stop("아직 내려받은 홈페이지가 없습니다")
    shutil.rmtree(folder / EDIT, ignore_errors=True)
    for f in (folder / ORIG).rglob("*"):
        if f.is_file():
            save_twin(folder, f.relative_to(folder / ORIG), f.read_bytes())


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def undo_stamp(safe):
    """아직 되돌리지 않은 가장 최근의 올리기 기록"""
    found = [p for p in (safe / "되돌리기").glob("*") if (p / "기록.json").exists() and not (p / "되돌림완료.txt").exists()]
    return max(found, key=lambda p: p.name) if found else None


def compare(old, new):
    """화면에 보여 줄 줄 수 변화"""
    a, b = Counter((old or b"").splitlines()), Counter(new.splitlines())
    return {"plus": (b - a).total(), "minus": (a - b).total(), "shrunk": bool(old) and len(new) < len(old) / 2}


# ---------- 서버 ----------
class Tls(ftplib.FTP_TLS):
    """자료 통로도 같은 보안 연결을 이어 쓴다. 이렇게 하지 않으면 거절하는 서버가 많다"""
    pin = None

    def check(self, sock):
        if self.pin and fingerprint(sock) != self.pin:
            raise Stop("서버의 보안 인증서가 전에 믿기로 한 것과 다릅니다. 접속하지 않았습니다. 호스팅 업체가 인증서를 바꿨는지 확인한 뒤 접속 설정을 다시 저장해 주세요")

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            conn = self.context.wrap_socket(conn, server_hostname=self.host, session=self.sock.session)
            self.check(conn)
        return conn, size


def fingerprint(sock):
    return hashlib.sha256(sock.getpeercert(True)).hexdigest()


def tls_context(trust):
    ctx = ssl.create_default_context() if not trust else ssl._create_unverified_context()
    ctx.maximum_version = ssl.TLSVersion.TLSv1_2    # 1.3은 자료 통로에서 연결을 이어 쓰지 못하는 서버가 많다
    return ctx


class Site:
    """job: 진행 상황을 적는 곳. job["cancel"]이 참이 되면 내려받기를 멈춘다"""

    def __init__(self, conf, password, job):
        self.conf, self.password, self.job, self.ftp, self.home = conf, password, job, None, ""

    def open(self):
        c = self.conf
        pin = c.get("cert")
        f = Tls(context=tls_context(pin), timeout=30, encoding="utf-8") if c["ssl"] else ftplib.FTP(timeout=30, encoding="utf-8")
        try:
            f.connect(c["host"], c["port"])
            if c["ssl"]:
                f.pin = pin
                try:
                    f.auth()
                except ssl.SSLCertVerificationError:
                    raise BadCert(self.peek())
                except ftplib.error_perm:
                    raise Stop("이 서버는 암호화 접속을 지원하지 않습니다. 접속 설정에서 '암호화 접속'을 끄면 접속할 수 있지만, 비밀번호가 암호화되지 않은 채 전송됩니다")
                f.check(f.sock)
            try:
                f.login(c["user"], self.password)
            except ftplib.error_perm:       # 계정이 잠기지 않게 다시 시도하지 않는다
                raise Stop("로그인에 실패했습니다. 아이디와 비밀번호를 확인해 주세요. 호스팅 업체의 해외 IP 차단이나 FTP 접속 허용 설정도 원인일 수 있습니다")
            if c["ssl"]:
                f.prot_p()
            try:
                f.sendcmd("OPTS UTF8 ON")
            except ftplib.Error:
                pass
            self.home = f.pwd().rstrip("/")
            f.voidcmd("TYPE I")
        except BaseException:
            f.close()
            raise
        self.ftp = f

    def peek(self):
        """확인되지 않는 인증서의 지문만 본다. 로그인은 하지 않는다"""
        f = Tls(context=tls_context(True), timeout=30)
        try:
            f.connect(self.conf["host"], self.conf["port"])
            f.auth()
            return fingerprint(f.sock)
        finally:
            f.close()

    def close(self):
        if self.ftp:
            self.ftp.close()
        self.ftp = None

    def do(self, fn):
        """연결이 끊기면 두 번까지 다시 이어서 한다"""
        for n in range(3):
            try:
                if not self.ftp:
                    self.open()
                return fn(self.ftp)
            except ftplib.error_perm as e:
                if str(e).startswith("550"):
                    raise Missing(str(e))
                raise Stop(f"서버가 거절했습니다: {str(e)[:200]}")
            except socket.gaierror:
                raise Stop("서버 주소를 찾을 수 없습니다. 호스트와 인터넷 연결을 확인해 주세요")
            except (OSError, EOFError, ftplib.Error) as e:
                self.close()
                if n == 2:
                    raise Stop(f"서버와 연결하지 못했습니다. 잠시 뒤 다시 해 주세요 ({str(e)[:150] or type(e).__name__})")
                time.sleep(1 + n)

    def path(self, rel=""):
        return "/".join([self.home, *[x for x in (self.conf["base"], rel) if x]]) or "/"

    def read(self, rel):
        def go(f):
            data = bytearray()
            with f.transfercmd("RETR " + self.path(rel)) as conn:
                while chunk := conn.recv(65536):
                    data.extend(chunk)
            f.voidresp()
            return bytes(data)
        return self.do(go)

    def write(self, rel, data):
        def go(f):
            with f.transfercmd("STOR " + self.path(rel)) as conn:
                conn.sendall(data)
                if isinstance(conn, ssl.SSLSocket):
                    conn.settimeout(5)
                    try:
                        conn.unwrap()
                    except OSError:         # 끝인사를 하지 않는 서버. 잘 올라갔는지는 다시 받아 확인한다
                        pass
            f.voidresp()
        try:
            self.do(go)
        except Missing:
            raise Stop(f"{rel}을 올릴 수 없습니다. 서버의 쓰기 권한을 확인해 주세요")

    def delete(self, rel):
        try:
            self.do(lambda f: f.delete(self.path(rel)))
        except Missing:
            pass

    def list(self, rel=""):
        """[(이름, 폴더인지, 크기)]"""
        def go(f):
            data = bytearray()
            f.cwd(self.path(rel))
            with f.transfercmd("LIST") as conn:
                while chunk := conn.recv(65536):
                    data.extend(chunk)
            f.voidresp()
            return bytes(data)
        raw = self.do(go)
        text = raw.decode("utf-8" if is_utf8(raw) else "cp949", "replace")
        rows, lines = [], [x for x in text.splitlines() if x.strip() and not re.match(r"total \d+$", x.strip())]
        known = 0
        for line in lines:
            if m := re.match(r"([-dl])\S{9,}\s+\d+\s+\S+\s+(?:\S+\s+)?(\d+)\s+\S+\s+\d{1,2}\s+[\d:]{4,5}\s(.+)$", line):
                known += 1
                if m[1] == "l":
                    continue
                row = (m[3], m[1] == "d", int(m[2]))
            elif m := re.match(r"\d\d-\d\d-\d{2,4}\s+\d\d:\d\d\s*(?:[AP]M)?\s+(<DIR>|\d+)\s+(.+)$", line):
                known += 1
                row = (m[2], m[1] == "<DIR>", 0 if m[1] == "<DIR>" else int(m[1]))
            else:
                continue
            if row[0] not in (".", ".."):
                rows.append(row)
        if lines and not known:
            raise Stop("서버가 보낸 파일 목록의 형식을 알아볼 수 없습니다")
        return rows

    # ---------- 작업 ----------
    def check(self):
        try:
            rows = self.list()
        except Missing:
            raise Stop(f"서버에 '{self.conf['base']}' 폴더가 없거나 열 권한이 없습니다")
        return {"dirs": sorted(n for n, d, _ in rows if d), "files": sorted(n for n, d, _ in rows if not d)[:60],
                "index": any(re.match(r"index\.", n, re.I) and not d for n, d, _ in rows)}

    def choose(self):
        """맨 위 폴더 중 무엇을 받을지 고르게 한다. 전에 고른 적이 있으면 그대로 켜 둔다"""
        before = self.conf.get("pick")
        dirs = [d for d in self.check()["dirs"] if d.lower() not in SKIP_DIRS and not BAD_NAME.search(d)]
        return {"choices": [{"name": d, "on": d in before if before is not None else not EXTRA.search(d)} for d in dirs]}

    def get(self, folder, pick=None):
        """pick: 맨 위에서 받을 폴더. None이면 전부"""
        if edits(folder):
            raise Stop("고친 뒤 아직 올리지 않은 파일이 있습니다. 먼저 올리거나 고친 내용을 버린 뒤 다시 받아 주세요")
        if (folder / EDIT).exists() and not (folder / ORIG).exists() and any((folder / EDIT).iterdir()):
            raise Stop(f"이 방의 폴더에 이미 '{EDIT}' 폴더가 있습니다. 덮어쓰지 않으려고 멈췄습니다. 그 폴더의 이름을 바꾼 뒤 다시 해 주세요")
        work = folder / GETTING
        shutil.rmtree(work, ignore_errors=True)
        skipped, saved, queue, seen, files, looked = [], 0, [""], set(), [], 0

        def alive():
            if self.job.get("cancel"):
                shutil.rmtree(work, ignore_errors=True)
                raise Stop("내려받기를 중지했습니다. 전에 받은 파일은 그대로입니다")

        while queue:        # 먼저 목록만 훑어 전체 개수와 용량을 알아낸다
            alive()
            d = queue.pop(0)
            looked += 1
            self.job["text"] = f"받을 파일을 세는 중: 폴더 {looked}개 확인, 파일 {len(files)}개 찾음"
            try:
                rows = self.list(d)
            except Missing:
                if not d:
                    raise Stop("홈페이지 폴더를 열 수 없습니다. 1번 연결 확인에서 폴더를 다시 골라 주세요")
                skipped.append(f"{d}/ : 목록을 열 수 없음")
                continue
            if not d and not any(n == ".htaccess" for n, _, _ in rows):     # 목록에 숨김 파일을 안 보여 주는 서버가 많다
                rows.append((".htaccess", False, -1))
            for name, is_dir, size in rows:
                rel = f"{d}/{name}" if d else name
                if BAD_NAME.search(name) or rel.lower() in seen:
                    skipped.append(f"{rel} : 윈도우에서 쓸 수 없거나 겹치는 이름")
                    continue
                seen.add(rel.lower())
                if is_dir:
                    if name.lower() in SKIP_DIRS:
                        skipped.append(f"{rel}/ : 자료·관리자 폴더라 제외")
                    elif not d and pick is not None and name not in pick:
                        skipped.append(f"{rel}/ : 받지 않기로 고른 폴더")
                    elif rel.count("/") >= 12:
                        skipped.append(f"{rel}/ : 너무 깊은 폴더")
                    else:
                        queue.append(rel)
                    continue
                if name != ".htaccess" and Path(name).suffix.lower() not in CODE:
                    continue
                if size > MAX_SIZE:
                    skipped.append(f"{rel} : 1MB 초과")
                    continue
                files.append((rel, size))
        at = {"done": 0, "total": len(files), "bytes": 0, "size": sum(max(0, s) for _, s in files), "since": time.time()}
        for n, (rel, size) in enumerate(files):
            alive()
            self.job.update(text=rel, progress={**at, "done": n})
            at["bytes"] += max(0, size)
            try:
                data = self.read(rel)
            except Missing:
                if size >= 0:
                    skipped.append(f"{rel} : 받을 권한이 없음")
                continue
            if SECRET.search(data):
                skipped.append(f"{rel} : 비밀번호나 DB 접속 정보가 있을 수 있어 저장하지 않음")
                continue
            try:
                save_twin(work, rel, data)
            except OSError:
                skipped.append(f"{rel} : 이 PC에 저장할 수 없음 (경로가 너무 긺)")
                continue
            saved += 1
        self.job.update(text="받은 파일을 정리하는 중", progress={**at, "done": len(files)})
        if not saved:
            raise Stop("받을 코드 파일이 없습니다. 1번 연결 확인에서 홈페이지 폴더를 다시 골라 주세요")
        try:
            for name in (ORIG, EDIT):
                if (folder / name).exists():
                    shutil.rmtree(folder / name)
                (work / name).rename(folder / name)
            work.rmdir()
        except OSError:
            raise Stop("받은 파일을 제자리에 놓지 못했습니다. 이 방의 폴더를 연 탐색기나 편집기를 닫고 다시 받아 주세요")
        (folder / SKIPPED).write_text("\n".join(skipped), encoding="utf-8")
        return {"count": saved, "skipped": len(skipped)}

    def plan(self, folder):
        """올릴 파일을 서버와 비교한다. 하나라도 위험하면 전체를 멈춘다"""
        found, lists, out = edits(folder), {}, []
        if not found:
            raise Stop("올릴 파일이 없습니다. 채팅방에서 먼저 파일을 고쳐 주세요")
        for rel, new, orig in found:
            if any(BAD_NAME.search(x) for x in rel.split("/")):
                raise Stop(f"{rel}은 서버에 올릴 수 없는 이름입니다")
            new = for_server(new, orig, rel)
            parent, _, name = rel.rpartition("/")
            if parent not in lists:
                try:
                    lists[parent] = {n for n, _, _ in self.list(parent)}
                except Missing:
                    raise Stop(f"서버에 '{parent}' 폴더가 없습니다. 새 폴더는 만들 수 없으니 있는 폴더에 넣어 달라고 채팅방에 부탁해 주세요")
            try:
                now = self.read(rel)
            except Missing:
                if name in lists[parent]:
                    raise Stop(f"서버의 {rel}을 백업할 수 없어 멈췄습니다")
                now = None
            if now is not None and orig is None:
                raise Stop(f"{rel}은 서버에 이미 있지만 내려받지 않은 파일입니다. 덮어쓰지 않으려고 멈췄습니다")
            if now != orig:
                raise Stop(f"{rel}이 내려받은 뒤 서버에서 바뀌었거나 지워졌습니다. 고친 내용을 버리고 다시 받은 뒤 고쳐야 합니다")
            out.append((rel, new, now))
        return out

    @staticmethod
    def token(plan):
        h = hashlib.sha256()
        for rel, new, now in plan:
            for part in (rel.encode("utf-8"), new, b"new" if now is None else b"old" + now):
                h.update(hashlib.sha256(part).digest())
        return h.hexdigest()

    def preview(self, folder):
        plan = self.last = self.plan(folder)        # 안전 검사(site_guard)가 이 내용을 본다
        return {"token": self.token(plan), "items": [{"path": r, "isNew": now is None, **compare(now, new)} for r, new, now in plan]}

    def put(self, folder, safe, token):
        plan = self.plan(folder)
        if self.token(plan) != token:
            raise Stop("확인한 뒤에 파일이 바뀌었습니다. 아무것도 올리지 않았습니다. 목록을 다시 확인해 주세요")
        stamp = safe / "되돌리기" / f"{time.strftime('%Y%m%d_%H%M%S')}_{time.time_ns() // 1000000 % 1000:03d}"
        for rel, new, now in plan:          # 올리기 전에 서버의 현재 파일과 기록부터 남긴다
            if now is not None:
                save(stamp / "이전" / rel, now)
        save(stamp / "기록.json", json.dumps([{"path": r, "isNew": now is None, "sha": hashlib.sha256(new).hexdigest()} for r, new, now in plan],
                                           ensure_ascii=False, indent=1).encode("utf-8"))
        done = []
        for rel, new, _ in plan:
            self.job["text"] = f"{rel} 올리는 중 ({len(done) + 1}/{len(plan)})"
            try:
                self.write(rel, new)
                same = self.read(rel) == new
            except (Stop, Missing) as e:
                raise Stop(f"{rel}을 올리다 실패했습니다. 홈페이지가 이상하면 4번 되돌리기를 눌러 주세요. 이유: {e}")
            if not same:
                raise Stop(f"{rel}이 서버에 다르게 올라갔습니다. 4번 되돌리기를 눌러 주세요")
            save_twin(folder, rel, new)
            done.append(rel)
        return {"files": done}

    def undo_preview(self, safe):
        stamp = undo_stamp(safe)
        if not stamp:
            raise Stop("되돌릴 기록이 없습니다")
        items = []
        for r in json.loads((stamp / "기록.json").read_text(encoding="utf-8")):
            try:
                now = hashlib.sha256(self.read(r["path"])).hexdigest()
            except Missing:
                now = None
            old = None if r["isNew"] else hashlib.sha256((stamp / "이전" / r["path"]).read_bytes()).hexdigest()
            items.append({"path": r["path"], "isNew": r["isNew"], "changed": now not in (r["sha"], old)})
        return {"token": stamp.name, "items": items, "time": time.mktime(time.strptime(stamp.name[:15], "%Y%m%d_%H%M%S"))}

    def undo(self, folder, safe, token):
        stamp = undo_stamp(safe)
        if not stamp or stamp.name != token:
            raise Stop("확인한 뒤에 기록이 바뀌었습니다. 다시 확인해 주세요")
        done = []
        for r in json.loads((stamp / "기록.json").read_text(encoding="utf-8")):
            rel, orig = r["path"], folder / ORIG / r["path"]
            self.job["text"] = f"{rel} 되돌리는 중"
            if r["isNew"]:
                self.delete(rel)
                orig.unlink(missing_ok=True)
            else:
                old = (stamp / "이전" / rel).read_bytes()
                try:
                    self.write(rel, old)
                    same = self.read(rel) == old
                except Missing:
                    same = False
                if not same:
                    raise Stop(f"{rel}을 되돌렸는지 확인하지 못했습니다. 되돌리기를 다시 눌러 주세요")
                save(orig, old)
            done.append(rel)
        (stamp / "되돌림완료.txt").write_text(time.strftime("%Y-%m-%d %H:%M:%S"), encoding="utf-8")
        return {"files": done}
