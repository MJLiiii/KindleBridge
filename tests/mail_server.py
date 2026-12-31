"""Stand-in mail server: mail_server.py CERTIFICATES TLS_PORT STARTTLS_PORT CONTROL_PORT

POST JSON to the control port to change how it behaves. The answer is everything it has seen.
"""

import base64
import email
import email.header
import hashlib
import http.server
import json
import socketserver
import ssl
import sys
import threading

ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(sys.argv[1] + "/server.pem", sys.argv[1] + "/server.key")
S = {"mails": [], "calls": 0, "auth": [], "say": [], "password": "secretpass", "drop": "", "size": 35882577, "starttls": True}


class H(socketserver.StreamRequestHandler):
    def setup(s):
        if s.server.tls:
            s.request = ctx.wrap_socket(s.request, server_side=True)
        s.secure = s.server.tls
        super().setup()

    def handle(s):
        w = lambda t: (s.wfile.write(t.encode() + b"\r\n"), s.wfile.flush())
        S["calls"] += 1
        w("220 hi")
        ok = False
        while True:
            l = s.rfile.readline().decode("utf-8", "replace").rstrip("\r\n")
            if not l:
                return
            c = l.split(" ")[0].upper()
            if c == "QUIT":
                w("221 bye")
                return
            if c == "EHLO":
                s.wfile.write(
                    b"250-hello\r\n250-SIZE %d\r\n" % S["size"]
                    + (b"" if s.secure or not S["starttls"] else b"250-STARTTLS\r\n")
                    + (b"250-AUTH LOGIN PLAIN\r\n" if s.secure else b"")
                    + b"250 8BITMIME\r\n"
                )
                s.wfile.flush()
            elif c == "STARTTLS":
                w("220 go")
                s.request = ctx.wrap_socket(s.request, server_side=True)
                s.rfile = s.request.makefile("rb")
                s.wfile = s.request.makefile("wb")
                s.secure = True
            elif c == "AUTH":
                u = base64.b64decode(l.split(" ")[2]).decode().split("\0")
                S["auth"].append([u[1], s.secure])
                ok = u[2] == S["password"]
                w("235 ok" if ok else "535 5.7.8 Username and Password not accepted")
            elif c == "DATA":
                if not ok:
                    w("530 auth")
                    continue
                w("354 go")
                b = []
                n = 0
                while True:
                    x = s.rfile.readline()
                    if x == b".\r\n" or not x:
                        break
                    b.append(x[1:] if x[:1] == b"." else x)
                    n += 1
                    if S["drop"] == "mid" and n > 20:
                        s.connection.close()
                        s.request.close()
                        return
                m = email.message_from_bytes(b"".join(b))
                if S["drop"] != "hang":
                    r = S["say"].pop(0) if S["say"] else "250 ok"
                    if r[0] == "2":
                        for p in m.walk():
                            if p.get_filename():
                                f = str(email.header.make_header(email.header.decode_header(p.get_filename())))
                                S["mails"].append(
                                    {
                                        "name": f,
                                        "to": m["To"],
                                        "from": m["From"],
                                        "len": len(p.get_payload(decode=True)),
                                        "sha": hashlib.sha256(p.get_payload(decode=True)).hexdigest(),
                                        "ctname": p.get_param("name"),
                                        "maxline": max(map(len, b)),
                                        "date": m["Date"],
                                        "id": m["Message-ID"],
                                    }
                                )
                    if S["drop"] == "end":
                        return
                    w(r)
                else:
                    threading.Event().wait(60)
                    return
            else:
                w("250 ok")


class T(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def handle_error(s, *a):
        pass


def srv(p, tls):
    x = T(("127.0.0.1", p), H)
    x.tls = tls
    threading.Thread(target=x.serve_forever, daemon=True).start()


srv(int(sys.argv[2]), True)
srv(int(sys.argv[3]), False)


class C(http.server.BaseHTTPRequestHandler):
    def log_message(s, *a):
        pass

    def do_POST(s):
        n = int(s.headers.get("Content-Length") or 0)
        d = json.loads(s.rfile.read(n) or b"{}")
        S.update(d)
        b = json.dumps(S).encode()
        s.send_response(200)
        s.send_header("Content-Length", str(len(b)))
        s.end_headers()
        s.wfile.write(b)


http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[4])), C).serve_forever()
