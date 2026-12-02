"""In-memory fake of the Drive v3 endpoints Timebox uses (same paths and fields), served under /fake-drive."""
import hashlib, json, re, threading, time, urllib.parse


class FakeDrive:
    def __init__(self):
        self.reset()

    def reset(self):
        self.files, self.n, self.token, self.delay, self.patches = {}, 0, "fake", 0, 0
        self.lock = threading.Lock()

    def by_role(self, role):
        return [f for f in self.files.values() if f["appProperties"].get("timebox") == role and not f["trashed"]]

    def _new(self, meta, data=b""):
        self.n += 1
        fid = f"f{self.n}"
        self.files[fid] = {"id": fid, "name": meta.get("name", "untitled"), "mimeType": meta.get("mimeType", ""),
                           "parents": meta.get("parents", []), "appProperties": meta.get("appProperties", {}), "trashed": False}
        self._set(fid, data)
        return self.files[fid]

    def _set(self, fid, data):
        f = self.files[fid]
        f["data"], f["md5Checksum"] = data, hashlib.md5(data).hexdigest()
        f["size"], f["modifiedTime"] = str(len(data)), time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())

    @staticmethod
    def _public(f):
        return {k: f[k] for k in ("id", "name", "md5Checksum", "modifiedTime", "trashed", "size")}

    def handle(self, h, method):
        u = urllib.parse.urlsplit(h.path)
        path, qs = u.path[len("/fake-drive"):], dict(urllib.parse.parse_qsl(u.query))
        body = h.rfile.read(int(h.headers.get("Content-Length") or 0))
        if h.headers.get("Authorization") != "Bearer " + self.token:
            return self._send(h, 401, {"error": {"code": 401, "message": "Invalid Credentials"}})
        with self.lock:
            m = re.fullmatch(r"/drive/v3/files/([\w-]+)", path)
            if method == "GET" and path == "/drive/v3/files":
                role = re.search(r"value='(\w+)'", qs.get("q", "")).group(1)
                return self._send(h, 200, {"files": [self._public(f) for f in self.by_role(role)]})
            if m and m.group(1) not in self.files:
                return self._send(h, 404, {"error": {"code": 404}})
            if method == "GET" and m:
                f = self.files[m.group(1)]
                if qs.get("alt") == "media":
                    return self._send(h, 200, f["data"], "application/x-sqlite3")
                return self._send(h, 200, self._public(f))
            if method == "DELETE" and m:
                del self.files[m.group(1)]
                return self._send(h, 204, None)
            if method == "POST" and path == "/drive/v3/files":
                return self._send(h, 200, self._public(self._new(json.loads(body))))
            if method == "POST" and path == "/upload/drive/v3/files":
                boundary = re.search(r"boundary=(\S+)", h.headers["Content-Type"]).group(1).encode()
                parts = [p.split(b"\r\n\r\n", 1)[1][:-2] for p in body.split(b"--" + boundary)[1:-1]]
                return self._send(h, 200, self._public(self._new(json.loads(parts[0]), parts[1])))
            mu = re.fullmatch(r"/upload/drive/v3/files/([\w-]+)", path)
            if method == "PATCH" and mu:
                if mu.group(1) not in self.files:
                    return self._send(h, 404, {"error": {"code": 404}})
                self.lock.release()
                try: time.sleep(self.delay)  # lets a test edit while an upload is in flight
                finally: self.lock.acquire()
                self._set(mu.group(1), body)
                self.patches += 1
                return self._send(h, 200, self._public(self.files[mu.group(1)]))
        return self._send(h, 400, {"error": {"code": 400, "message": "fake drive: unknown " + method + " " + path}})

    @staticmethod
    def _send(h, code, payload, ctype="application/json"):
        data = b"" if payload is None else payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        h.send_response(code)
        h.send_header("Content-Type", ctype)
        h.send_header("Content-Length", str(len(data)))
        h.end_headers()
        h.wfile.write(data)


FAKE = FakeDrive()

# Points the app at the fake and replaces the Google sign-in popup with an instant fake token.
STUB = r"""
window.TB_TEST_CONFIG = { GOOGLE_CLIENT_ID: 'test-client', DRIVE_BASE: location.origin + '/fake-drive' };
window.google = { accounts: { oauth2: {
  initTokenClient: (o) => ({ requestAccessToken: () => setTimeout(() => o.callback({ access_token: window.__fakeToken || 'fake' }), 0) }),
  revoke: (t, cb) => cb && cb(),
} } };
"""
