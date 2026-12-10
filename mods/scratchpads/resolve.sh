#!/bin/sh
# Scratchpady sesji Claude Code uruchomionych w podanych terminalach herdr-core.
# Argumenty: adresy terminali (t21 t1b ...). Wynik: linie JSON, jedna na sesję.
# Terminal -> proces z HC_TERMINAL_ID w /proc/<pid>/environ -> ~/.claude/sessions/<pid>.json
# -> sessionId -> /tmp/claude-<uid>/s/<pierwsze 8 bajtów sha256(sessionId) mod 10^12>/scratchpad.
exec python3 -I - "$@" <<'PY'
import hashlib, json, os, sys
want = set(sys.argv[1:])
base = f"/tmp/claude-{os.getuid()}/s"
sessions = os.path.expanduser("~/.claude/sessions")
for pid in os.listdir("/proc"):
    if not pid.isdigit():
        continue
    path = os.path.join(sessions, pid + ".json")
    if not os.path.exists(path):
        continue
    try:
        with open(f"/proc/{pid}/environ", "rb") as f:
            env = dict(e.split(b"=", 1) for e in f.read().split(b"\0") if b"=" in e)
        terminal = env.get(b"HC_TERMINAL_ID", b"").decode()
        if terminal not in want:
            continue
        with open(path) as f:
            s = json.load(f)
        if str(s.get("pid")) != pid or not s.get("sessionId"):
            continue
        sid = s["sessionId"]
        n = int.from_bytes(hashlib.sha256(sid.encode()).digest()[:8], "big") % 10**12
        pad = f"{base}/{n:012d}/scratchpad"
        print(json.dumps({"terminal": terminal, "pid": int(pid), "session": sid,
                          "name": s.get("name"), "cwd": s.get("cwd"),
                          "dir": pad, "exists": os.path.isdir(pad)}))
    except (OSError, ValueError):
        continue
PY
