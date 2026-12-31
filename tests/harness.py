"""Runs the plugin inside a real Zotero with an empty library, a fake home folder and a stand-in mail server."""

import json
import os
import random
import shutil
import signal
import subprocess
import sys
import time
import urllib.request

import pymupdf

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
PLUGIN_ID = "kindlebridge@mjliiii.github.io"

SLOT = int(os.environ.get("KB_SLOT", "1"))  # parallel runs use different ports and folders
ZOTERO = os.environ.get("KB_ZOTERO", "")  # folder that holds zotero-bin
PLUGIN = os.environ.get("KB_PLUGIN", "")  # the .xpi to test
BASE = 24000 + SLOT * 1000
ZOTERO_PORT, MAIL_CONTROL, MAIL_TLS, MAIL_STARTTLS = BASE + 1, BASE + 2, BASE + 465, BASE + 587
RUN = os.path.join(CACHE, "run", str(SLOT))
DRIVE = RUN + "/home/Library/CloudStorage/GoogleDrive-x/My Drive"

PREFS = {
    "extensions.autoDisableScopes": 0,
    "extensions.enabledScopes": 15,
    "extensions.zotero.httpServer.port": ZOTERO_PORT,
    "extensions.zotero.httpServer.localAPI.enabled": True,
    "extensions.zotero.firstRun2": False,
    "extensions.zotero.firstRunGuidance": False,
    "extensions.zotero.dataDir": RUN + "/data",
    "extensions.zotero.useDataDir": True,
    "app.update.enabled": False,
    "extensions.zotero.automaticScraperUpdates": False,
    "extensions.zotero.reportTranslationFailure": False,
    "extensions.zotero.debug.store": True,
}


def _post(port, path, text, timeout=120):
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", text.encode(), {"Content-Type": "text/plain"})
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    return json.loads(direct.open(request, timeout=timeout).read())


def js(code, **values):
    """Run the body of an async function inside Zotero. K is the plugin."""
    names = "".join(f"let {name}={json.dumps(value)};" for name, value in values.items())
    reply = _post(ZOTERO_PORT, "/test/eval", "let K=Zotero.KindleBridge;" + names + code)
    if "err" in reply:
        raise AssertionError(reply["err"] + "\n" + (reply.get("stack") or ""))
    return reply["ok"]


def smtp(**settings):
    """Change how the mail server behaves, and get what it has seen."""
    return _post(MAIL_CONTROL, "/", json.dumps(settings))


def pdf(path, seed, pages=2):
    """A PDF with random words. The same seed gives the same words."""
    r = random.Random(seed)
    words = ["".join(r.choice("abcdefghijklmnoprstuvw") for _ in range(r.randint(4, 9))) for _ in range(400)]
    doc = pymupdf.open()
    for _ in range(pages):
        page = doc.new_page()
        for line in range(30):
            page.insert_text((72, 80 + line * 20), " ".join(r.choice(words) for _ in range(9)), fontsize=11)
    doc.save(path)
    return path


def annotate(source, target, lines=(2,), age=60):
    """What a Kindle export looks like: the same pages with highlights drawn on them."""
    doc = pymupdf.open(source)
    for line in lines:
        box = pymupdf.Rect(72, 70 + line * 20, 300, 84 + line * 20)
        doc[0].draw_rect(box, color=None, fill=(1, 0.9, 0.3), fill_opacity=0.4)
    doc.save(target)
    os.utime(target, (time.time() - age,) * 2)


def mark(source, target, *marks, age=60):
    """Marks as a real Kindle Scribe Colorsoft stores them: PDF annotations without an ID, author, date or text.

    A mark is (kind, page, first line, last line). The kinds are highlight, underline, ink and text.
    """
    doc = pymupdf.open(source)
    for kind, number, first, last in marks:
        page = doc[number]
        lines = [pymupdf.Rect(b[:4]) for b in page.get_text("dict")["blocks"] for b in [line["bbox"] for line in b.get("lines", [])]]
        boxes = lines[first : last + 1]
        if kind == "ink":
            annot = page.add_ink_annot([[(80, 700), (120, 720), (160, 705)]])
        elif kind == "text":
            annot = page.add_text_annot(boxes[0].tl, "Typed on the Kindle")
        else:
            annot = getattr(page, f"add_{kind}_annot")([(b + (0, 0.5, 0, -0.5)).quad for b in boxes])
            annot.set_colors(stroke=(1, 0.968627, 0.686275))
            annot.set_opacity(0.4)
            annot.update()
        for name in ("NM", "T", "M", "CreationDate", "Subj"):
            doc.xref_set_key(annot.xref, name, "null")
    doc.save(target)
    os.utime(target, (time.time() - age,) * 2)


def _bridge():
    """A tiny plugin that lets js() reach into Zotero. It is only ever in the test profile."""
    path = os.path.join(RUN, "bridge.xpi")
    subprocess.run(["zip", "-qj", path, *(os.path.join(HERE, "bridge", n) for n in ("manifest.json", "bootstrap.js"))], check=True)
    return path


def start(fresh=True):
    if fresh:
        shutil.rmtree(RUN, ignore_errors=True)
    extensions = RUN + "/profile/extensions"
    for folder in (extensions, RUN + "/data", RUN + "/home"):
        os.makedirs(folder, exist_ok=True)
    if fresh:
        shutil.copy(_bridge(), extensions + "/bridge@test.invalid.xpi")
        shutil.copy(PLUGIN, f"{extensions}/{PLUGIN_ID}.xpi")
        with open(RUN + "/profile/user.js", "w") as f:
            f.writelines(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in PREFS.items())
    env = {k: v for k, v in os.environ.items() if k.lower() not in ("http_proxy", "https_proxy")}
    env.update(HOME=RUN + "/home", MOZ_DISABLE_CONTENT_SANDBOX="1")
    command = [ZOTERO + "/zotero-bin", "-app", "app/application.ini", "-profile", RUN + "/profile", "-no-remote", "-debug-text"]
    with open(RUN + "/zotero.log", "a") as log:
        start.process = subprocess.Popen(command, cwd=ZOTERO, env=env, stdout=log, stderr=log, start_new_session=True)
    for _ in range(120):
        try:
            if js("return !!K?.state"):
                break
        except OSError:
            pass
        time.sleep(0.5)
    else:
        stop()
        raise RuntimeError(f"Zotero did not start. See {RUN}/zotero.log")
    with open(CACHE + "/tls/ca.pem") as f:
        ca = "".join(line.strip() for line in f if "-----" not in line)
    js(
        """Cc["@mozilla.org/security/x509certdb;1"].getService(Ci.nsIX509CertDB).addCertFromBase64(ca, "CTu,Cu,Tu");
        K.Mail.tlsPorts.push(port); K.Mail.timeout = 15000""",
        ca=ca,
        port=MAIL_TLS,
    )


def stop():
    try:
        os.killpg(start.process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    start.process.wait()


def mail_server():
    process = subprocess.Popen(
        [sys.executable, os.path.join(HERE, "mail_server.py"), CACHE + "/tls", str(MAIL_TLS), str(MAIL_STARTTLS), str(MAIL_CONTROL)]
    )
    for _ in range(50):
        try:
            smtp()
            return process
        except OSError:
            time.sleep(0.1)
    raise RuntimeError("the stand-in mail server did not start")
