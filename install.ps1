# AI 통합채팅 설치 - 설치.bat을 더블클릭하면 이 파일이 실행된다
# 하는 일: 파이썬 준비 -> 클로드/코덱스/안티그래비티 설치와 로그인 -> 바탕화면 바로가기 -> 실행
$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Ver = (Select-String -Path "$Here\server.py" -Pattern '^VERSION = "([\d.]+)"' | Select-Object -First 1).Matches.Groups[1].Value   # 버전은 server.py에서 읽는다
$Host.UI.RawUI.WindowTitle = "AI 통합채팅 $Ver 설치"
$Home_ = $env:USERPROFILE

function Say($t, $c = "Gray") { Write-Host $t -ForegroundColor $c }
function Refresh-Path {
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}
function Newest($pattern) {
    Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
function Has-Winget { [bool](Get-Command winget -ErrorAction SilentlyContinue) }

# server.py의 find_exe와 같은 곳을 찾는다
function Find-AI($ai) {
    switch ($ai) {
        "claude" {
            $p = Newest "$Home_\.vscode\extensions\anthropic.claude-code-*\resources\native-binary\claude.exe"
            if (-not $p) { $p = Newest "$Home_\AppData\Roaming\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe" }
            if (-not $p) { $p = Newest "$Home_\.local\bin\claude.exe" }
            if (-not $p) { $p = (Get-Command claude.exe -ErrorAction SilentlyContinue).Source }
        }
        "codex" {
            $p = (Get-Command codex.exe -ErrorAction SilentlyContinue).Source
            if (-not $p) { $p = Newest "$Home_\.vscode\extensions\openai.chatgpt-*\bin\windows-x86_64\codex.exe" }
            if (-not $p) { $p = Get-ChildItem "$Home_\AppData\Roaming\npm\node_modules\@openai\codex" -Recurse -Filter codex.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
        }
        "agy" {
            $p = Newest "$Home_\.gemini\bin\agy.exe"
            if (-not $p) { $p = Newest "$Home_\AppData\Local\agy\bin\agy.exe" }
            if (-not $p) { $p = (Get-Command agy.exe -ErrorAction SilentlyContinue).Source }
        }
    }
    return $p
}

function Find-Pythonw {
    foreach ($v in "313", "312", "314", "311") {
        $p = "$env:LOCALAPPDATA\Programs\Python\Python$v\pythonw.exe"
        if (Test-Path $p) { return $p }
        $p = "$env:ProgramFiles\Python$v\pythonw.exe"
        if (Test-Path $p) { return $p }
    }
    if (Get-Command py.exe -ErrorAction SilentlyContinue) {
        $exe = & py.exe -3 -c "import sys; print(sys.executable)" 2>$null
        if ($exe) { $w = Join-Path (Split-Path $exe) "pythonw.exe"; if (Test-Path $w) { return $w } }
    }
    return $null
}

Clear-Host
Say "==============================================" Cyan
Say "   AI 통합채팅 설치   (버전 $Ver)" Cyan
Say "   클로드, 코덱스, 안티그래비티와 한 화면에서 대화" Cyan
Say "==============================================" Cyan
Say ""

# ---------- 1. 파이썬 ----------
Say "[1/4] 파이썬 확인" White
$pyw = Find-Pythonw
if (-not $pyw) {
    Say "  파이썬이 없습니다. 지금 설치합니다. (1~2분)" Yellow
    if (Has-Winget) {
        winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
        Refresh-Path
        $pyw = Find-Pythonw
    }
    if (-not $pyw) {
        Say "  자동 설치에 실패했습니다. 열리는 페이지에서 파이썬을 설치한 뒤 설치.bat을 다시 실행해 주세요." Red
        Start-Process "https://www.python.org/downloads/"
        Read-Host "엔터를 누르면 닫힙니다"; exit 1
    }
}
Say "  준비됨: $pyw" Green
Say ""

# ---------- 2. AI 프로그램 ----------
Say "[2/4] AI 프로그램 확인 (없는 것은 자동으로 설치합니다)" White
$names = [ordered]@{ claude = "클로드"; codex = "코덱스"; agy = "안티그래비티" }
$fresh = @()       # 이번에 새로 설치한 AI. 로그인이 필요하다
foreach ($ai in $names.Keys) {
    $n = $names[$ai]
    if (Find-AI $ai) { Say "  $n : 설치되어 있음" Green; continue }
    Say "  $n 설치 중..." Yellow
    switch ($ai) {
        "claude" {
            if (-not (Get-Command git.exe -ErrorAction SilentlyContinue) -and (Has-Winget)) {
                Say "  클로드가 쓰는 Git을 먼저 설치합니다." Yellow
                winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
                Refresh-Path
            }
            Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression
        }
        "codex" {
            if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
                Say "  코덱스 설치에 필요한 Node.js를 먼저 설치합니다." Yellow
                if (Has-Winget) { winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements }
                Refresh-Path
            }
            $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
            if (-not $npm -and (Test-Path "$env:ProgramFiles\nodejs\npm.cmd")) { $npm = "$env:ProgramFiles\nodejs\npm.cmd" }
            if ($npm) { & $npm install -g @openai/codex } else { Say "  Node.js 설치에 실패했습니다." Red }
        }
        "agy" { Invoke-RestMethod https://antigravity.google/cli/install.ps1 | Invoke-Expression }
    }
    Refresh-Path
    if (Find-AI $ai) { Say "  $n 설치 완료" Green; $fresh += $ai } else { Say "  $n 설치에 실패했습니다. 채팅에서 이 AI만 빠집니다." Red }
}
Say ""

# ---------- 3. 로그인 ----------
Say "[3/4] 로그인" White
if (-not $fresh) { Say "  새로 설치한 AI가 없어 건너뜁니다." DarkGray }
foreach ($ai in $fresh) {
    $n = $names[$ai]; $exe = Find-AI $ai
    Say "  $n 로그인 창을 엽니다. 안내대로 본인 계정으로 로그인한 뒤, 그 창을 닫으면 다음으로 넘어갑니다." Yellow
    if ($ai -eq "codex") { Start-Process -FilePath $exe -ArgumentList "login" -Wait } else { Start-Process -FilePath $exe -Wait }
}
Say ""

# ---------- 4. 바로가기 ----------
Say "[4/4] 바로가기 만들기" White
$shell = New-Object -ComObject WScript.Shell
$targets = @([Environment]::GetFolderPath("Desktop"), (Join-Path ([Environment]::GetFolderPath("Programs")) ""))
foreach ($dir in $targets) {
    $lnk = $shell.CreateShortcut((Join-Path $dir "AI 통합채팅.lnk"))
    $lnk.TargetPath = $pyw
    $lnk.Arguments = "`"$Here\server.py`""
    $lnk.WorkingDirectory = $Here
    $lnk.IconLocation = "$Here\아이콘\icon.ico,0"
    $lnk.Save()
}
Say "  바탕화면과 시작 메뉴에 'AI 통합채팅'을 만들었습니다." Green
Say ""
Say "버전 $Ver 설치가 끝났습니다. 지금 실행합니다." Cyan
Start-Process -FilePath $pyw -ArgumentList "`"$Here\server.py`"" -WorkingDirectory $Here
Start-Sleep 2
