#!/usr/bin/env python3
"""Muse · Claude · Gemini 사용량을 시계 모양 링 이미지(usage.png)와 usage.json으로 만든다.

컴퓨터(각 CLI에 로그인된 곳)에서 30분마다 실행하고, 결과를 비밀 Gist로 올리면
휴대폰 KWGT 위젯이 그 이미지를 불러와 홈화면에 보여 준다.

    python3 usage_widget.py run          # 조회 → 그리기 → 올리기
    python3 usage_widget.py collect      # 조회만 (usage.json)
    python3 usage_widget.py render       # usage.json → usage.png
    python3 usage_widget.py debug        # 각 서비스의 원본 응답 출력
"""
from __future__ import annotations

import datetime as dt
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONFIG_PATH = Path(os.environ.get("USAGE_WIDGET_CONFIG", HERE / "config.json"))
OUT_DIR = HERE / "out"
CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage"


# ───────────────────────── 공통 ─────────────────────────

def load_config() -> dict:
    if CONFIG_PATH.exists():
        return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    return {}


def now_local() -> dt.datetime:
    return dt.datetime.now().astimezone()


def parse_time(value) -> dt.datetime | None:
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        ts = value / 1000 if value > 1e12 else value
        return dt.datetime.fromtimestamp(ts).astimezone()
    try:
        return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00")).astimezone()
    except ValueError:
        return None


def to_pct(value, key: str = "") -> float | None:
    """숫자나 '42%' 같은 글자를 0~100 퍼센트로 바꾼다. 0~1 비율은 100을 곱한다."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        m = re.search(r"-?\d+(?:\.\d+)?", value)
        if not m:
            return None
        num = float(m.group())
        return max(0.0, min(100.0, num if "%" in value else num))
    if not isinstance(value, (int, float)):
        return None
    num = float(value)
    k = key.lower()
    if "fraction" in k or "ratio" in k or (isinstance(value, float) and 0 <= num <= 1.0
                                            and "pct" not in k and "percent" not in k):
        num *= 100
    return max(0.0, min(100.0, num))


def window_of(text: str) -> str | None:
    t = text.lower().replace("_", " ").replace("-", " ")
    if re.search(r"\b(5 ?h|5 ?hour|five ?hour|5시간|session)\b", t) or "five hour" in t or "5시간" in t:
        return "five_hour"
    if re.search(r"(week|weekly|7 ?day|seven ?day|주간)", t):
        return "weekly"
    return None


def empty(name: str) -> dict:
    return {"name": name, "weekly": None, "five_hour": None,
            "weekly_reset": None, "five_hour_reset": None,
            "extra": None, "error": None}


# ───────────────────────── Claude ─────────────────────────

def claude_credentials() -> dict | None:
    """Claude Code가 `claude auth login`으로 저장한 OAuth 자격 증명을 읽는다."""
    if platform.system() == "Darwin":
        try:
            raw = subprocess.run(
                ["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"],
                capture_output=True, text=True, timeout=10).stdout.strip()
            if raw:
                return json.loads(raw).get("claudeAiOauth")
        except Exception:
            pass
    config_dir = Path(os.environ.get("CLAUDE_CONFIG_DIR", Path.home() / ".claude"))
    path = config_dir / ".credentials.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8")).get("claudeAiOauth")
    return None


def fetch_claude(cfg: dict, debug: bool = False) -> dict:
    res = empty("Claude")
    creds = claude_credentials()
    if not creds or not creds.get("accessToken"):
        res["error"] = "로그인 필요"
        res["hint"] = "claude auth login 을 실행하세요"
        return res
    scopes = creds.get("scopes") or []
    if scopes and "user:profile" not in scopes:
        res["error"] = "권한 없음"
        res["hint"] = "setup-token 토큰입니다. claude auth login 으로 다시 로그인하세요"
        return res
    req = urllib.request.Request(CLAUDE_USAGE_URL, headers={
        "Authorization": f"Bearer {creds['accessToken']}",
        "anthropic-beta": "oauth-2025-04-20",
        "Content-Type": "application/json",
        "User-Agent": "usage-widget/1.0",
    })
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")[:300]
        if e.code == 401:
            res["error"] = "토큰 만료"
            res["hint"] = "claude 를 한 번 실행하면 토큰이 새로 고쳐집니다"
        elif e.code == 403:
            res["error"] = "권한 없음"
            res["hint"] = "claude auth login 으로 다시 로그인하세요"
        else:
            res["error"] = f"HTTP {e.code}"
        if debug:
            print("[claude]", e.code, body)
        return res
    except Exception as e:  # 네트워크 오류
        res["error"] = "연결 실패"
        res["hint"] = str(e)[:120]
        return res
    if debug:
        print("[claude]", json.dumps(data, ensure_ascii=False, indent=2))
    five, week = data.get("five_hour") or {}, data.get("seven_day") or {}
    res["five_hour"] = to_pct(five.get("utilization"), "pct")
    res["weekly"] = to_pct(week.get("utilization"), "pct")
    res["five_hour_reset"] = (parse_time(five.get("resets_at")) or None)
    res["weekly_reset"] = (parse_time(week.get("resets_at")) or None)
    return res


# ───────────────────────── Gemini (Antigravity CLI) ─────────────────────────

def _walk(node, path=""):
    if isinstance(node, dict):
        yield path, node
        for k, v in node.items():
            yield from _walk(v, f"{path}/{k}")
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _walk(v, f"{path}[{i}]")


def parse_agy_json(data, group_filter: str = "") -> dict:
    """`agy usage --json` 출력에서 5시간·주간 '남은 %'를 찾아 '쓴 %'로 바꾼다.

    출력 형식이 공개 문서에 자세히 나와 있지 않아, 키 이름으로 넓게 찾는다.
    모델 그룹이 여러 개면 가장 많이 쓴(가장 적게 남은) 그룹을 고른다.
    """
    best: dict[str, tuple[float, dt.datetime | None]] = {}
    for path, obj in _walk(data):
        flat = json.dumps(obj, ensure_ascii=False).lower()
        if group_filter and group_filter.lower() not in (path + flat).lower():
            continue
        used = None
        for k, v in obj.items():
            lk = k.lower()
            if isinstance(v, (dict, list)):
                continue
            if "remain" in lk or "left" in lk or "available" in lk:
                p = to_pct(v, lk)
                if p is not None and ("pct" in lk or "percent" in lk or "fraction" in lk
                                      or "ratio" in lk or isinstance(v, str) or p <= 100):
                    used = 100 - p
            elif ("used" in lk or "usage" in lk or "utilization" in lk) and \
                    ("pct" in lk or "percent" in lk or "fraction" in lk or "utilization" in lk):
                used = to_pct(v, lk)
        if used is None:
            continue
        label = " ".join(str(v) for k, v in obj.items()
                         if isinstance(v, str) and k.lower() in
                         ("window", "period", "type", "limit", "name", "kind", "interval", "duration"))
        win = window_of(label) or window_of(path) or window_of(flat)
        if not win:
            continue
        reset = None
        for k, v in obj.items():
            if "reset" in k.lower():
                reset = parse_time(v)
        if win not in best or used > best[win][0]:
            best[win] = (used, reset)
    out = {}
    for win, (used, reset) in best.items():
        out[win] = used
        out[f"{win}_reset"] = reset
    return out


def parse_agy_text(text: str, group_filter: str = "") -> dict:
    out: dict = {}
    for line in text.splitlines():
        if group_filter and group_filter.lower() not in line.lower():
            continue
        m = re.search(r"(\d+(?:\.\d+)?)\s*%", line)
        win = window_of(line)
        if not m or not win:
            continue
        val = float(m.group(1))
        used = 100 - val if re.search(r"left|remain|남", line, re.I) else val
        if used > out.get(win, -1):
            out[win] = used
    return out


def fetch_gemini(cfg: dict, debug: bool = False) -> dict:
    res = empty("Gemini")
    g = cfg.get("gemini", {})
    exe = g.get("agy_path") or shutil.which("agy")
    if not exe:
        res["error"] = "agy 없음"
        res["hint"] = "Antigravity CLI(agy)를 설치하고 로그인하세요"
        return res
    group = g.get("group", "")
    try:
        p = subprocess.run([exe, "usage", "--json"], capture_output=True, text=True,
                           timeout=60, encoding="utf-8", errors="replace")
        text = p.stdout.strip()
        if debug:
            print("[gemini] agy usage --json →", p.returncode, "\n", text, "\n", p.stderr[:500])
        parsed = {}
        if p.returncode == 0 and text:
            try:
                parsed = parse_agy_json(json.loads(text), group)
            except json.JSONDecodeError:
                parsed = parse_agy_text(text, group)
        if not parsed:
            p = subprocess.run([exe, "usage"], capture_output=True, text=True,
                               timeout=60, encoding="utf-8", errors="replace")
            if debug:
                print("[gemini] agy usage →", p.returncode, "\n", p.stdout, "\n", p.stderr[:500])
            parsed = parse_agy_text(p.stdout, group)
            if not parsed and re.search(r"api key|login|sign in", p.stdout + p.stderr, re.I):
                res["error"] = "로그인 필요"
                res["hint"] = "agy 에 구글 계정으로 로그인하세요 (API 키 로그인은 사용량 조회 불가)"
                return res
    except subprocess.TimeoutExpired:
        res["error"] = "시간 초과"
        return res
    if not parsed:
        res["error"] = "형식 모름"
        res["hint"] = "python3 usage_widget.py debug 결과를 확인하세요"
        return res
    for k in ("weekly", "five_hour", "weekly_reset", "five_hour_reset"):
        if parsed.get(k) is not None:
            res[k] = parsed[k]
    return res


# ───────────────────────── Muse (Meta) ─────────────────────────

def normalize_muse(data: dict) -> dict:
    """Muse 조회 결과(JSON)를 위젯 형식으로 맞춘다.

    받는 키(아무거나 일부만 있어도 됨):
      weekly_used_pct / weekly_remaining_pct / weekly_used & weekly_limit (토큰 수)
      five_hour_used_pct / five_hour_remaining_pct
      weekly_reset, five_hour_reset (ISO 시각)
      extra_tokens (남은 추가 토큰: 숫자 또는 '1.2B' 같은 글자)
    """
    out: dict = {}
    for win in ("weekly", "five_hour"):
        if data.get(f"{win}_used_pct") is not None:
            out[win] = to_pct(data[f"{win}_used_pct"], "pct")
        elif data.get(f"{win}_remaining_pct") is not None:
            out[win] = 100 - to_pct(data[f"{win}_remaining_pct"], "pct")
        elif data.get(f"{win}_used") is not None and data.get(f"{win}_limit"):
            out[win] = max(0.0, min(100.0, 100 * float(data[f"{win}_used"]) / float(data[f"{win}_limit"])))
        out[f"{win}_reset"] = parse_time(data.get(f"{win}_reset"))
    extra = data.get("extra_tokens")
    if extra is not None:
        out["extra"] = extra if isinstance(extra, str) else short_num(float(extra))
    return out


def fetch_muse(cfg: dict, debug: bool = False) -> dict:
    res = empty("Muse")
    m = cfg.get("muse", {})
    data = None
    if m.get("command"):
        try:
            p = subprocess.run(m["command"], shell=True, capture_output=True, text=True,
                               timeout=90, encoding="utf-8", errors="replace")
            if debug:
                print("[muse]", p.returncode, "\n", p.stdout, "\n", p.stderr[:500])
            if p.returncode != 0:
                res["error"] = "조회 실패"
                res["hint"] = (p.stderr or p.stdout).strip()[:120]
                return res
            data = json.loads(p.stdout)
        except subprocess.TimeoutExpired:
            res["error"] = "시간 초과"
            return res
        except json.JSONDecodeError:
            res["error"] = "형식 모름"
            res["hint"] = "muse.command 는 JSON 을 출력해야 합니다"
            return res
    elif m.get("manual"):
        data = m["manual"]
    else:
        res["error"] = "설정 필요"
        res["hint"] = "config.json 의 muse.command 를 채우세요"
        return res
    res.update({k: v for k, v in normalize_muse(data).items() if v is not None})
    return res


# ───────────────────────── 조회 ─────────────────────────

def collect(cfg: dict, debug: bool = False) -> dict:
    services = []
    for fn in (fetch_muse, fetch_claude, fetch_gemini):
        try:
            services.append(fn(cfg, debug))
        except Exception as e:  # 한 서비스가 실패해도 나머지는 보여 준다
            r = empty(fn.__name__.replace("fetch_", "").title())
            r["error"] = "오류"
            r["hint"] = str(e)[:120]
            services.append(r)
    for s in services:
        vals = [v for v in (s["weekly"], s["five_hour"]) if v is not None]
        s["peak"] = max(vals) if vals else None
        for k in ("weekly_reset", "five_hour_reset"):
            if isinstance(s.get(k), dt.datetime):
                s[k] = s[k].isoformat()
    return {"updated": now_local().isoformat(timespec="seconds"), "services": services}


# ───────────────────────── 그리기 ─────────────────────────

def short_num(n: float) -> str:
    for unit, size in (("B", 1e9), ("M", 1e6), ("K", 1e3)):
        if abs(n) >= size:
            v = n / size
            return f"{v:.1f}{unit}".replace(".0" + unit, unit)
    return f"{n:.0f}"


def short_reset(iso: str | None) -> str:
    t = parse_time(iso)
    if not t:
        return ""
    sec = (t - now_local()).total_seconds()
    if sec <= 0:
        return "곧"
    h, m = int(sec // 3600), int(sec % 3600 // 60)
    if h >= 24:
        return f"{h // 24}일"
    return f"{h}시간" if h else f"{max(m, 1)}분"


def level_color(p: float | None, theme: dict):
    if p is None:
        return theme["muted"]
    if p >= 90:
        return theme["red"]
    if p >= 70:
        return theme["amber"]
    return theme["green"]


FONT_CANDIDATES = [
    "C:/Windows/Fonts/malgunbd.ttf", "C:/Windows/Fonts/malgun.ttf",
    "/System/Library/Fonts/AppleSDGothicNeo.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/nanum/NanumGothicBold.ttf",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
]


def font_path(cfg: dict) -> str | None:
    for p in [cfg.get("font_path")] + FONT_CANDIDATES:
        if p and Path(p).exists():
            return p
    return None


def render(data: dict, cfg: dict, out_path: Path) -> Path:
    from PIL import Image, ImageDraw, ImageFont

    dark = cfg.get("theme", "dark") != "light"
    theme = {
        "bg": (22, 24, 29, 235) if dark else (250, 250, 252, 240),
        "fg": (240, 242, 246) if dark else (28, 30, 36),
        "sub": (160, 166, 178) if dark else (96, 102, 114),
        "track": (52, 56, 66) if dark else (226, 229, 235),
        "muted": (90, 96, 108) if dark else (180, 184, 192),
        "tick": (110, 116, 128) if dark else (170, 174, 184),
        "green": (52, 199, 120), "amber": (255, 176, 32), "red": (255, 82, 82),
    }
    S = 2  # 크게 그린 뒤 줄여서 테두리를 매끄럽게
    W, H = 1200, 640
    img = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    fp = font_path(cfg)

    def font(size):
        return ImageFont.truetype(fp, size * S) if fp else ImageFont.load_default(size * S)

    def fit(text, size, max_w, min_size=16):
        """글씨가 칸을 넘지 않게 줄이고, 그래도 넘으면 말줄임표로 자른다."""
        while size > min_size and d.textlength(text, font=font(size)) > max_w * S:
            size -= 1
        f = font(size)
        while text and d.textlength(text, font=f) > max_w * S:
            text = text[:-2] + "…"
        return text, f

    def text_c(x, y, text, size, color, max_w):
        t, f = fit(text, size, max_w)
        d.text((x * S, y * S), t, font=f, fill=color, anchor="mm")

    d.rounded_rectangle((0, 0, W * S - 1, H * S - 1), radius=44 * S, fill=theme["bg"])

    col_w = W / 3
    cy, r_out, w_out, r_in, w_in = 255, 150, 24, 112, 18
    import math

    for i, s in enumerate(data["services"]):
        cx = col_w * i + col_w / 2
        pad = 24
        # 이름
        text_c(cx, 50, s["name"], 42, theme["fg"], col_w - 2 * pad)

        # 시계 눈금(12개)
        for k in range(12):
            a = math.radians(k * 30 - 90)
            r1, r2 = r_out + 18, r_out + (30 if k % 3 == 0 else 24)
            d.line(((cx + r1 * math.cos(a)) * S, (cy + r1 * math.sin(a)) * S,
                    (cx + r2 * math.cos(a)) * S, (cy + r2 * math.sin(a)) * S),
                   fill=theme["tick"], width=(4 if k % 3 == 0 else 2) * S)

        def ring(r, w, pct):
            box = ((cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S)
            d.arc(box, 0, 360, fill=theme["track"], width=w * S)
            if pct:
                end = -90 + 360 * pct / 100
                d.arc(box, -90, end, fill=level_color(pct, theme), width=w * S)
                # 끝을 둥글게
                for ang in (-90, end):
                    a = math.radians(ang)
                    rr = r - w / 2
                    ex, ey = cx + rr * math.cos(a), cy + rr * math.sin(a)
                    d.ellipse(((ex - w / 2) * S, (ey - w / 2) * S, (ex + w / 2) * S, (ey + w / 2) * S),
                              fill=level_color(pct, theme))

        ring(r_out, w_out, s.get("weekly"))  # 바깥: 주간
        ring(r_in, w_in, s.get("five_hour"))  # 안쪽: 5시간

        # 가운데 숫자: 더 많이 쓴 쪽 %
        inner_w = 2 * (r_in - w_in) - 20
        if s.get("error") and s.get("peak") is None:
            text_c(cx, cy, s["error"], 34, theme["red"], inner_w)
        else:
            peak = s.get("peak")
            text_c(cx, cy - 6, "—" if peak is None else f"{peak:.0f}%", 72,
                   level_color(peak, theme), inner_w)
            which = ""
            if s.get("weekly") is not None and s.get("five_hour") is not None:
                which = "주간" if s["weekly"] >= s["five_hour"] else "5시간"
            if which:
                text_c(cx, cy + 44, which, 26, theme["sub"], inner_w)

        # 상세: 줄마다 따로, 칸을 넘지 않게 (초기화까지 남은 시간은 가장 큰 단위 하나만)
        lines = []
        wk, fh = s.get("weekly"), s.get("five_hour")
        lines.append(("주간 " + ("—" if wk is None else f"{wk:.0f}%")
                      + (f" · {short_reset(s.get('weekly_reset'))}" if s.get("weekly_reset") else ""),
                      theme["fg"]))
        lines.append(("5시간 " + ("—" if fh is None else f"{fh:.0f}%")
                      + (f" · {short_reset(s.get('five_hour_reset'))}" if s.get("five_hour_reset") else ""),
                      theme["fg"]))
        if s.get("extra") is not None:
            lines.append((f"추가 {s['extra']} 남음", theme["sub"]))
        elif s.get("error") and s.get("peak") is not None:
            lines.append((s["error"], theme["red"]))
        y = cy + r_out + 60
        for text, color in lines:
            text_c(cx, y, text, 34, color, col_w - 2 * pad)
            y += 46

        if i:
            d.line(((col_w * i) * S, 40 * S, (col_w * i) * S, (H - 40) * S),
                   fill=theme["track"], width=2 * S)

    upd = parse_time(data.get("updated"))
    if upd:
        text_c(W - 110, H - 24, upd.strftime("%H:%M 갱신"), 22, theme["sub"], 200)

    img = img.resize((W, H), Image.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path)
    return out_path


# ───────────────────────── 올리기 ─────────────────────────

def publish(cfg: dict, files: list[Path]) -> None:
    pub = cfg.get("publish", {})
    gist_dir = pub.get("gist_dir")
    if not gist_dir:
        print("publish.gist_dir 가 비어 있어 올리지 않았습니다. 파일:", *files)
        return
    g = Path(gist_dir).expanduser()
    for f in files:
        shutil.copy2(f, g / f.name)
    run = lambda *a: subprocess.run(["git", "-C", str(g), *a], capture_output=True, text=True)
    run("add", *[f.name for f in files])
    if run("diff", "--cached", "--quiet").returncode == 0:
        return
    run("commit", "-m", "update usage")
    p = run("push")
    if p.returncode != 0:
        print("gist push 실패:", p.stderr.strip()[:300], file=sys.stderr)


# ───────────────────────── 실행 ─────────────────────────

def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "run"
    cfg = load_config()
    OUT_DIR.mkdir(exist_ok=True)
    json_path, png_path = OUT_DIR / "usage.json", OUT_DIR / "usage.png"

    if cmd == "debug":
        print(json.dumps(collect(cfg, debug=True), ensure_ascii=False, indent=2))
        return 0
    if cmd in ("collect", "run"):
        data = collect(cfg)
        json_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    else:
        data = json.loads(json_path.read_text(encoding="utf-8"))
    if cmd in ("render", "run"):
        render(data, cfg, png_path)
    if cmd == "run":
        publish(cfg, [png_path, json_path])
    for s in data["services"]:
        if s.get("error"):
            print(f"{s['name']}: {s['error']} — {s.get('hint', '')}")
    print("완료:", png_path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
