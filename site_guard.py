"""홈페이지에 올리기 전 안전 검사. 서버 파일은 바꾸지 않고, 고친 내용(전 → 후)만 살핀다.

막음(block): 그대로 올리면 깨지는 것이 확인된 것. 고치기 전에는 사용자도 올릴 수 없다.
물음(ask):   전화, 카톡, 상담, 첫 화면, 공통 파일처럼 영향이 크거나 확인하지 못한 것. 자동으로 올리지 않는다.
원래부터 있던 문제는 탓하지 않도록 늘 고치기 전과 비교한다. AI가 고칠 수 없는 프로그램 폴더에 둔다.
"""
import os, posixpath, re, shutil, ssl, subprocess, tempfile, urllib.error, urllib.parse, urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from xml.etree import ElementTree

PAGE = (".php", ".html", ".htm", ".inc", ".tpl")
FIRST = re.compile(r"^(mobile/)?index(_en|_jp|_cn)?\.(php|html?)$", re.I)
SHARED = re.compile(r"(^|/)((pc-)?includes?|inc|common|lib|config)/|(^|/)(_?header|_?footer|dehead|common|config|quick|qmenu)[^/]*$|\.(css|js|htaccess)$", re.I)
CONTACT = re.compile(r"counsel|consult|reserv|kakao|phone|qcrply|personal", re.I)
CONTACT_LINE = re.compile(r"tel:|kakao|<form|</form|<input|<select|<textarea|onsubmit|\.submit\s*\(|counsel|/link/phone", re.I)
OLD_COPY = re.compile(r"\d{6,8}|backup|before|test|_old|delete|bak|copy|\(", re.I)
ATTR = re.compile(r"""(?<![\w-])(src|href|data-src|data-original|data-lazy|poster|action|background)\s*=\s*\\?(["'])(.*?)\\?\2""", re.I | re.S)
CSS_URL = re.compile(r"""url\(\s*["']?([^"')]+)["']?\s*\)""", re.I)
FULL = re.compile(r"""["']((?:https?:)?//[^"'\s<>]+\.(?:jpe?g|png|gif|webp|svg|js|css|mp4))(?:\?[^"']*)?["']""", re.I)
DYNAMIC = re.compile(r"<\?|\?>|\$|[{}]|[\"']\s*[+.]|[+.]\s*[\"']|\"|'")
TEL_OK = re.compile(r"tel:\+?[\d.\-() ]{7,20}$", re.I)
NEW_PHP = re.compile(rb"\?->|\bmatch\s*\(|\bfn\s*\(|\?\?=|\b(str_contains|str_starts_with|str_ends_with|array_key_first|array_key_last)\s*\(")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 (site check)"
HIDE = getattr(subprocess, "CREATE_NO_WINDOW", 0)
MAX_URLS = 80


def text_of(raw):
    for enc in ("utf-8-sig", "cp949"):
        try:
            return (raw or b"").decode(enc)
        except UnicodeDecodeError:
            pass
    return raw.decode("utf-8", "replace")


# ---------- 문법 ----------
def php_exe():
    found = shutil.which("php")
    if found:
        return found
    root = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft/WinGet/Packages"      # 설치 뒤 프로그램을 다시 켜지 않으면 PATH에 없다
    return next((str(p) for p in sorted(root.glob("PHP.PHP*/php.exe"), reverse=True)), None) if root.is_dir() else None


def run_lint(cmd, raw, ext):
    """문제가 있으면 그 이유, 없으면 빈 글"""
    fd, name = tempfile.mkstemp(suffix=ext, prefix="guard_")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
        p = subprocess.run([*cmd, name], capture_output=True, timeout=30, creationflags=HIDE)
        if p.returncode == 0:
            return ""
        out = (p.stdout + b"\n" + p.stderr).decode("utf-8", "replace").replace(name, "")
        line = next((x.strip() for x in out.splitlines() if re.search(r"(Parse|Fatal|Syntax) ?error", x, re.I)), out.strip()[:200])
        at = re.match(r"\s*:(\d+)", out)        # node는 첫 줄에 줄 번호만 적는다
        return line[:200] + (f" ({at.group(1)}번째 줄)" if at else "")
    finally:
        os.unlink(name)


def lint(rel, new, old):
    """(막을 이유, 물을 이유). 고치기 전부터 있던 오류는 막지 않고 알리기만 한다"""
    low = rel.lower()
    if low.endswith(".xml"):
        def check(raw):
            try:
                ElementTree.fromstring(raw)
                return ""
            except (ElementTree.ParseError, ValueError, LookupError) as e:
                return str(e)
    elif low.endswith((".php", ".inc")):
        exe = php_exe()
        if not exe:
            return "", f"{rel}: PHP 문법 검사 도구가 없어 문법을 확인하지 못함"

        def check(raw):
            return run_lint([exe, "-n", "-d", "short_open_tag=1", "-d", "display_errors=1", "-l"], raw, ".php")
    elif low.endswith(".js"):
        exe = shutil.which("node")
        if not exe:
            return "", f"{rel}: 자바스크립트 문법을 확인하지 못함"

        def check(raw):
            return run_lint([exe, "--check"], raw, ".js")
    else:
        return "", ""
    try:
        why = check(new)
        if not why:
            return "", ""
        if old is not None and check(old):
            return "", f"{rel}: 고치기 전부터 문법 검사를 통과하지 못하는 파일 ({why[:100]})"
        return f"{rel}: 문법 오류. 올리면 페이지가 열리지 않습니다 ({why})", ""
    except (OSError, subprocess.SubprocessError) as e:
        return "", f"{rel}: 문법을 확인하지 못함 ({type(e).__name__})"


# ---------- 주소 ----------
def urls(text):
    text = re.sub(r"<!--(?!\[if).*?-->", "", text, flags=re.S)
    out = Counter((m[1].lower(), m[3].strip()) for m in ATTR.finditer(text))
    out.update(("url", m[1].strip()) for m in CSS_URL.finditer(text))
    seen = {v for _k, v in out}
    out.update(("url", m[1]) for m in FULL.finditer(text) if m[1] not in seen)
    return out


def resolve(rel, url, site):
    """그 파일이 화면에 나올 때 브라우저가 여는 주소. mobile 폴더는 m 주소의 맨 위 폴더다"""
    phone = rel.lower().startswith("mobile/")
    page = f"https://{'m.' if phone else ''}{site}/" + urllib.parse.quote(rel[len("mobile/"):] if phone else rel)
    return urllib.parse.urljoin(page, url.replace("&amp;", "&"))


def opens(url):
    """'ok', 'missing'(없는 주소), 'unknown'(확인 못 함). 앞부분만 받고 끊는다"""
    try:
        parts = urllib.parse.urlsplit(url)
        url = urllib.parse.urlunsplit(parts._replace(path=urllib.parse.quote(parts.path, safe="/%:@!$&'()*+,;=~-._"),
                                                     query=urllib.parse.quote(parts.query, safe="=&%:/?@!$'()*+,;~-._"), fragment=""))
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-0"})
        with urllib.request.urlopen(req, timeout=12, context=ssl.create_default_context()):
            return "ok"
    except urllib.error.HTTPError as e:
        return "missing" if e.code in (404, 410) else "ok" if e.code == 416 else "unknown"
    except (OSError, ValueError):
        return "unknown"


def check_urls(items, site, opener=opens):
    """새로 적거나 바꾼 주소를 전부 열어 본다. 일부만 뽑아 보지 않는다"""
    block, ask, todo = [], [], {}
    fresh = {resolve(rel, "/" + (rel[len("mobile/"):] if rel.startswith("mobile/") else rel), site) for rel, _n, old in items if old is None}
    own = re.compile(rf"^(?:https?:)?//(?:www\.)?{re.escape(site)}(/.*)$", re.I | re.S)
    for rel, new, old in items:
        if not rel.lower().endswith(PAGE + (".css", ".js")):
            continue
        before = urls(text_of(old))
        full = {m[1] for _k, v in before if (m := own.match(v))}
        for (kind, v) in urls(text_of(new)) - before:
            low = v.lower()
            if low.startswith("tel:"):
                if not DYNAMIC.search(v) and not TEL_OK.match(v):
                    block.append(f"{rel}: 전화가 걸리지 않는 번호 '{v[:60]}'")
                continue
            if low.startswith(("#", "javascript:", "mailto:", "sms:", "data:", "about:")):
                continue
            if not v:
                if kind in ("src", "poster"):
                    ask.append(f"{rel}: 주소가 빈 {kind}가 생김")
                continue
            if rel.lower().startswith("mobile/") and v in full and DYNAMIC.search(v):       # m 주소는 mobile 폴더가 맨 위라 다른 곳을 가리킨다
                block.append(f"{rel}: 모바일 주소를 '/…'로 짧게 바꿈 '{v[:80]}'. m 주소에서는 사진이 깨지니 https://{site}/…로 적어야 합니다")
                continue
            if kind == "action":        # 상담 접수 주소일 수 있어 열어 보지 않는다. 양식 비교에서 묻는다
                continue
            if DYNAMIC.search(v):
                ask.append(f"{rel}: 프로그램이 만드는 주소라 열어 보지 못함 '{v[:80]}'")
                continue
            to = resolve(rel, v, site)
            if to.startswith("http") and to.split("?")[0] not in fresh:
                if re.search(r"logout|delete|_proc|download", to, re.I):
                    ask.append(f"{rel}: 열어 보면 안 되는 종류의 주소라 확인하지 못함 '{v[:80]}'")
                else:
                    todo.setdefault(to, []).append((rel, v))
    if len(todo) > MAX_URLS:
        ask.append(f"새 주소가 {len(todo)}개라 {MAX_URLS}개만 확인함")
    look = list(todo)[:MAX_URLS]
    with ThreadPoolExecutor(8) as pool:
        states = dict(zip(look, pool.map(opener, look)))
    for to, state in states.items():
        if state == "ok":
            continue
        rel, v = todo[to][0]
        mine = re.fullmatch(rf"(www\.|m\.)?{re.escape(site)}", urllib.parse.urlsplit(to).hostname or "", re.I)
        # 공통 파일 안의 상대 주소는 불러 쓰는 페이지의 위치에 따라 달라져 단정할 수 없다
        loose = SHARED.search(rel) and not re.match(r"(https?:)?/", v) and not rel.lower().endswith(".css")
        if state == "missing" and mine and not loose:
            block.append(f"{rel}: 없는 주소 '{v[:80]}' (열어 본 주소: {to[:120]})")
        else:
            ask.append(f"{rel}: {'없는 주소로 보임' if state == 'missing' else '열리는지 확인하지 못함'} '{v[:80]}'")
    return block, ask


# ---------- 전화, 카톡, 상담 ----------
def parts(text):
    text = re.sub(r"<!--(?!\[if).*?-->", "", text, flags=re.S)
    tags = re.findall(r"<(?:form|input|select|textarea|button)\b(?:<\?.*?\?>|[^>])*>", text, re.I | re.S)
    pick = lambda tag, a: (m[2] if (m := re.search(rf"""(?<![\w-]){a}\s*=\s*(["'])(.*?)\1""", tag, re.I | re.S)) else "")
    forms = [t for t in tags if t[:5].lower() == "<form"]
    return {"상담 양식": Counter(["form"] * len(forms)), "전송 주소": Counter(pick(t, "action") for t in forms),
            "연결된 동작": Counter(x for t in tags for a in ("onsubmit", "onclick") if (x := pick(t, a))),
            "입력란": Counter(x for t in tags if t[:5].lower() != "<form" if (x := pick(t, "name"))),
            "전화 링크": Counter(re.findall(r"tel:[^\"'\s<>]+", text, re.I)),
            "카톡 링크": Counter(re.findall(r"""["'\s]((?:https?:)?//[^"'\s<>]*(?:/kakao\.php|pf\.kakao|open\.kakao)[^"'\s<>]*)""", text, re.I))}


def contact(rel, new, old):
    """상담 양식과 전화·카톡 링크를 고치기 전과 견준다"""
    if old is None or not rel.lower().endswith(PAGE + (".js",)):
        return []
    a, b, out = parts(text_of(old)), parts(text_of(new)), []
    for name in a:
        gone, came = a[name] - b[name], b[name] - a[name]
        if gone or came:
            show = lambda c: ", ".join(f"'{x[:50]}'" for x in list(c)[:3]) + (f" 외 {len(c) - 3}개" if len(c) > 3 else "")
            out.append(f"{rel}: {name} 바뀜." + (f" 빠짐 {show(gone)}" if gone else "") + (f" 새로 생김 {show(came)}" if came else ""))
    return out


def sensitive(rel, new, old):
    """왜 사람이 봐야 하는 파일인지. 아니면 빈 글"""
    if FIRST.match(rel):
        return "첫 화면"
    if CONTACT.search(rel):
        return "전화·카톡·상담 파일"
    if SHARED.search(rel):
        return "여러 페이지가 함께 쓰는 공통 파일"
    a, b = Counter(text_of(old).splitlines()), Counter(text_of(new).splitlines())
    if any(CONTACT_LINE.search(x) for x in ((a - b) + (b - a))):
        return "전화·카톡·상담과 관련된 줄"
    return ""


def review(items, site, opener=opens):
    """items: [(경로, 올릴 내용, 서버의 지금 내용 또는 None)]. {"block": [...], "ask": [...], "contact": 직원이 확인할 일이 있는지}"""
    block, ask, touch = [], [], False
    with ThreadPoolExecutor(6) as pool:
        checked = list(pool.map(lambda x: lint(*x), items))
    for (rel, new, old), (bad, hmm) in zip(items, checked):
        if old and not new.strip():
            block.append(f"{rel}: 내용이 모두 사라짐")
        block += [bad] if bad else []
        ask += [hmm] if hmm else []
        if rel.lower().endswith((".php", ".inc")) and set(NEW_PHP.findall(new)) - set(NEW_PHP.findall(old or b"")) or \
                rel.lower().endswith((".php", ".inc")) and len(NEW_PHP.findall(new)) > len(NEW_PHP.findall(old or b"")):
            ask.append(f"{rel}: 서버의 PHP가 오래됐으면 오류가 나는 새 문법을 씀")
        why = sensitive(rel, new, old)
        changed = contact(rel, new, old)
        if why:
            ask.append(f"{rel}: {why}")
        ask += changed
        touch = touch or bool(changed) or why.startswith("전화") or why.startswith("여러") or why == "첫 화면"
    b, a = check_urls(items, site, opener)
    return {"block": list(dict.fromkeys(block + b))[:20], "ask": list(dict.fromkeys(ask + a))[:30], "contact": touch}


def users_of(root, files, limit=4):
    """공통 파일을 불러 쓰는 실제 페이지 몇 개. 옛 사본으로 보이는 이름은 뺀다. PC와 모바일을 고루 고른다"""
    names = [f for f in files if SHARED.search(f) and not f.lower().endswith(".htaccess")]
    if not names:
        return []
    found = {True: [], False: []}
    keys = [(posixpath.basename(f).encode("utf-8"), f.startswith("mobile/")) for f in names]
    for here, dirs, rows in os.walk(root):
        rel = os.path.relpath(here, root).replace("\\", "/")
        rel = "" if rel == "." else rel + "/"
        dirs[:] = [d for d in dirs if not OLD_COPY.search(d)]
        if SHARED.search(rel):
            continue
        for n in rows:
            p = rel + n
            if not n.lower().endswith((".php", ".html")) or OLD_COPY.search(n) or FIRST.match(p) or SHARED.search(p) or re.search(r"_proc|ajax|modify|upload|view|index\w", p, re.I):
                continue
            phone = p.startswith("mobile/")
            if not any(ph == phone for _k, ph in keys):
                continue
            raw = open(os.path.join(here, n), "rb").read()
            if any(ph == phone and re.search(rb"(?:include|require|src\s*=|href\s*=)[^\n]*" + re.escape(k), raw) for k, ph in keys):
                found[phone].append(p)
    out = []
    for rows in found.values():
        rows.sort(key=lambda p: (not CONTACT.search(p), p.count("/"), p))
        talk = [p for p in rows if CONTACT.search(p)][:1]
        out += talk + [p for p in rows if p not in talk][:max(1, limit // 2 - len(talk))]
    return out[:limit]
