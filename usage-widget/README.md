# AI 사용량 위젯 (Muse · Claude · Gemini)

![미리보기](preview.png)

- 한 줄에 세 개: **바깥 링 = 주간 한도**, **안쪽 링 = 5시간 한도**, **가운데 숫자 = 더 많이 쓴 쪽 %** (그 아래 작게 어느 쪽인지)
- 아래 상세는 한 줄에 하나씩, 칸을 넘으면 글씨를 줄이고 그래도 넘으면 `…`로 잘라 겹치지 않음
- 색: 70% 미만 초록, 90% 미만 주황, 그 이상 빨강. 초기화까지 남은 시간은 가장 큰 단위 하나만(`3일`, `2시간`, `29분`)
- 30분마다 컴퓨터가 다시 조회해 이미지를 비밀 Gist에 올리고, 휴대폰 KWGT가 그 이미지를 불러온다

```
컴퓨터(CLI 로그인된 곳) ── 30분마다 usage_widget.py run ──▶ 비밀 Gist(usage.png) ◀── KWGT 위젯
```

## 1. 컴퓨터 준비

```bash
pip install pillow
cp config.example.json config.json      # Windows: copy config.example.json config.json
```

### Claude
Settings > Usage의 **5시간 한도·주간 한도 %**를 그대로 가져온다(`api.anthropic.com/api/oauth/usage`).
`claude setup-token`으로 만든 토큰은 `user:inference` 권한만 있어 이 조회가 안 되므로, 권한 있는 로그인으로 바꾼다.
스크립트가 **기존 토큰을 먼저 `~/.claude-token-backup/날짜시각/`에 백업**한 뒤 `claude auth login`을 실행한다.

```bash
./claude_relogin.sh                     # macOS / Linux
powershell -ExecutionPolicy Bypass -File claude_relogin.ps1   # Windows
```
백업 대상: `~/.claude/.credentials.json`, macOS 키체인 항목, `CLAUDE_CODE_OAUTH_TOKEN` 환경 변수(setup-token).
이 환경 변수가 남아 있으면 새 로그인 대신 그 토큰이 쓰이므로, Windows는 스크립트가 사용자 변수에서 지우고,
macOS/Linux는 `~/.zshrc` 등에서 해당 줄을 직접 지운다. 다른 곳에서 setup-token이 필요하면 백업 파일에서 되돌린다.

### Gemini
Antigravity CLI(v1.5.22 이상)의 `agy usage --json`(실패하면 `agy usage`)에서 남은 %를 읽어 **쓴 % = 100 − 남은 %**로 바꾼다.
모델 그룹(Gemini Pro, Flash 등)이 여러 개면 가장 많이 쓴 그룹을 보여 준다. 특정 그룹만 보려면 `config.json`의 `gemini.group`에 `"Gemini Pro"`처럼 적는다.
API 키로 로그인하면 `agy usage`가 동작하지 않으니 구글 계정으로 로그인해야 한다.

### Muse (Meta)
`config.json`의 `muse.command`에 쓰고 있는 조회 명령을 넣는다. 그 명령은 아래 JSON을 출력하면 된다(있는 키만 써도 됨).

```json
{
  "weekly_used_pct": 64,            // 또는 weekly_remaining_pct, 또는 weekly_used + weekly_limit(토큰 수)
  "five_hour_used_pct": null,       // Muse는 주간 한도만 있으면 비워 둠 → 안쪽 링은 빈 칸
  "weekly_reset": "2026-12-17T09:00:00+09:00",
  "extra_tokens": 1200000000        // 남은 추가 토큰(숫자 또는 "1.2B")
}
```
명령이 없을 때는 `"manual": { ... }`에 같은 형식으로 직접 적어 두면 그 값을 쓴다.

### 확인
```bash
python3 usage_widget.py debug   # 각 서비스의 원본 응답과 해석 결과
python3 usage_widget.py run     # out/usage.png 생성(+ 올리기)
```
문제가 있으면 링 가운데에 `로그인 필요`, `권한 없음`, `토큰 만료`, `형식 모름` 같은 짧은 이유가 빨간 글씨로 뜨고, 터미널에 해결 방법이 나온다.

## 2. 비밀 Gist로 올리기 (한 번만)

```bash
gh gist create --secret config.example.json     # 출력된 주소의 마지막 부분이 GIST_ID
git clone https://gist.github.com/GIST_ID.git ~/usage-gist
gh auth setup-git                               # push 인증
```
`config.json`의 `publish.gist_dir`에 `~/usage-gist`(Windows는 `C:/Users/이름/usage-gist`)를 적는다.
이미지 주소: `https://gist.githubusercontent.com/<GitHub아이디>/GIST_ID/raw/usage.png`
(비밀 Gist는 검색에 안 나오지만 주소를 아는 사람은 볼 수 있다. 사용량 %만 담기고 토큰은 올라가지 않는다.)

## 3. 30분마다 자동 실행

```bash
./schedule.sh                                              # macOS / Linux (crontab)
powershell -ExecutionPolicy Bypass -File schedule.ps1      # Windows (작업 스케줄러)
```
컴퓨터가 꺼져 있는 동안은 갱신되지 않고, 이미지 오른쪽 아래 `HH:MM 갱신` 시각으로 마지막 조회 시점을 알 수 있다.

## 4. 휴대폰 홈화면에 붙이기 (Android · KWGT)

1. Play 스토어에서 **KWGT Kustom Widget Maker** 설치
2. 홈화면 빈 곳을 길게 누름 → **위젯** → 목록에서 **KWGT** → 가로로 긴 **4x2** 크기를 끌어다 놓기
3. 놓은 빈 위젯을 탭하면 KWGT 편집기가 열림 → 오른쪽 위 **＋** → **이미지(Image)** 추가
4. 이미지 항목 → **비트맵(Bitmap)** 옆 계산기(수식) 아이콘 → 아래 수식 붙여넣기  
   ```
   $"https://gist.githubusercontent.com/<GitHub아이디>/GIST_ID/raw/usage.png?t=" + df(yyMMddHH) + if(df(m) >= 30, "b", "a")$
   ```
   끝의 `?t=…`는 30분마다 주소를 바꿔 휴대폰이 옛 이미지를 계속 쓰지 않게 한다.
5. **너비**를 위젯 너비에 맞춤(이미지 비율 1200×640) → 오른쪽 위 저장(💾)
6. KWGT 설정 → **업데이트 간격**을 30분 이하로. 배터리 최적화에서 KWGT를 **제외**하면 더 정확히 갱신된다.
7. 편집기 메뉴(⋮) → **프리셋 내보내기**로 저장해 두면, 다음에 위젯을 새로 놓을 때 빈 위젯을 탭(또는 길게 눌러 **위젯 편집**) → **내보낸 항목** 탭에서 이 프리셋을 바로 고를 수 있다. 크기는 홈화면에서 위젯을 길게 눌러 조절한다.

> 메뉴 이름은 KWGT 버전·휴대폰 제조사에 따라 조금 다를 수 있다.

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `usage_widget.py` | 조회(`collect`) · 그리기(`render`) · 올리기 · 한 번에(`run`) · 원본 확인(`debug`) |
| `claude_relogin.sh` / `.ps1` | 기존 Claude 토큰 백업 후 `claude auth login` |
| `schedule.sh` / `.ps1` | 30분마다 자동 실행 등록 |
| `config.example.json` | 설정 견본 (`config.json`으로 복사해 사용, git에 안 올라감) |
