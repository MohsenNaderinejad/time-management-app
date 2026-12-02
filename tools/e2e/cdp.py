"""Minimal Chrome DevTools Protocol client (stdlib only) for headless e2e checks."""
import base64, json, os, socket, struct, subprocess, tempfile, time, urllib.request, shutil


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def find_browser():
    """$CHROME if set, else the first Chrome/Chromium/Edge on PATH."""
    if os.environ.get("CHROME"):
        return os.environ["CHROME"]
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"):
        path = shutil.which(name)
        if path:
            return path
    raise RuntimeError("No Chrome/Chromium/Edge found. Set CHROME=/path/to/browser.")


class CDP:
    def __init__(self, width=1400, height=900):
        port = self.port = free_port()
        self.profile = tempfile.mkdtemp(prefix="timebox-e2e-")
        self.proc = subprocess.Popen([find_browser(), "--headless=new", "--no-sandbox", "--disable-gpu",
            f"--remote-debugging-port={port}", f"--user-data-dir={self.profile}", f"--window-size={width},{height}",
            "--no-first-run", "--no-default-browser-check", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        page = None
        for _ in range(150):
            try:
                tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json"))
                page = [t for t in tabs if t["type"] == "page"][0]
                break
            except Exception:
                time.sleep(0.1)
        if page is None:
            self.close()
            raise RuntimeError("Browser did not start (no DevTools endpoint)")
        self._connect(page["webSocketDebuggerUrl"])
        self.id = 0
        self.events = []
        self.call("Runtime.enable"); self.call("Page.enable"); self.call("Log.enable")

    def _connect(self, url):
        rest = url.split("://", 1)[1]
        hostport, path = rest.split("/", 1)
        host, port = hostport.split(":")
        self.sock = socket.create_connection((host, int(port)))
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f"GET /{path} HTTP/1.1\r\nHost: {hostport}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
               f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.sock.recv(4096)
        self.buf = buf.split(b"\r\n\r\n", 1)[1]

    def _send(self, text):
        data = text.encode()
        hdr = bytearray([0x81])
        n = len(data)
        if n < 126: hdr.append(0x80 | n)
        elif n < 65536: hdr.append(0x80 | 126); hdr += struct.pack(">H", n)
        else: hdr.append(0x80 | 127); hdr += struct.pack(">Q", n)
        mask = os.urandom(4)
        hdr += mask
        self.sock.sendall(bytes(hdr) + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(1 << 16)
            if not chunk: raise EOFError
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _recv(self):
        msg = b""
        while True:
            b0, b1 = self._read(2)
            n = b1 & 0x7F
            if n == 126: n = struct.unpack(">H", self._read(2))[0]
            elif n == 127: n = struct.unpack(">Q", self._read(8))[0]
            payload = self._read(n)
            msg += payload
            if b0 & 0x80: return json.loads(msg)

    def call(self, method, **params):
        self.id += 1
        my = self.id
        self._send(json.dumps({"id": my, "method": method, "params": params}))
        while True:
            m = self._recv()
            if m.get("id") == my:
                if "error" in m: raise RuntimeError(f"{method}: {m['error']}")
                return m.get("result", {})
            self.events.append(m)

    def js(self, expr, await_promise=True):
        r = self.call("Runtime.evaluate", expression=expr, awaitPromise=await_promise, returnByValue=True, userGesture=True)
        if "exceptionDetails" in r:
            raise RuntimeError("JS error: " + json.dumps(r["exceptionDetails"])[:800])
        return r["result"].get("value")

    def wait(self, expr, timeout=10):
        t = time.time()
        while time.time() - t < timeout:
            try:
                if self.js("!!(" + expr + ")"): return True
            except RuntimeError:
                pass
            time.sleep(0.1)
        raise TimeoutError("wait timed out: " + expr)

    def goto(self, url):
        self.call("Page.navigate", url=url)
        time.sleep(0.3)

    def new_tab(self, url):
        """A second page in the same browser (same profile, so same IndexedDB and locks)."""
        tid = self.call("Target.createTarget", url=url)["targetId"]
        tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json"))
        t = object.__new__(CDP)
        t.port, t.id, t.events = self.port, 0, []
        t._connect([x for x in tabs if x["id"] == tid][0]["webSocketDebuggerUrl"])
        t.call("Runtime.enable"); t.call("Page.enable")
        return t

    def mouse(self, typ, x, y, buttons=1, button="left", mods=0, clicks=1):
        self.call("Input.dispatchMouseEvent", type=typ, x=x, y=y, button=button, buttons=buttons, modifiers=mods, clickCount=clicks)

    def drag(self, x1, y1, x2, y2, steps=8):
        self.mouse("mouseMoved", x1, y1, buttons=0)
        self.mouse("mousePressed", x1, y1)
        for i in range(1, steps + 1):
            self.mouse("mouseMoved", x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps)
        self.mouse("mouseReleased", x2, y2, buttons=0)

    def key(self, key, code=None, mods=0, text=None, vk=0):
        p = dict(key=key, code=code or key, modifiers=mods, windowsVirtualKeyCode=vk)
        self.call("Input.dispatchKeyEvent", type="keyDown" if text is None else "keyDown", text=text or "", **p)
        self.call("Input.dispatchKeyEvent", type="keyUp", **p)

    def type(self, s):
        self.call("Input.insertText", text=s)

    def shot(self, path):
        r = self.call("Page.captureScreenshot", format="png")
        open(path, "wb").write(base64.b64decode(r["data"]))

    def console_errors(self):
        out = []
        for e in self.events:
            if e.get("method") == "Runtime.consoleAPICalled" and e["params"]["type"] in ("error", "warning"):
                out.append(" ".join(str(a.get("value", a.get("description", ""))) for a in e["params"]["args"]))
            if e.get("method") == "Runtime.exceptionThrown":
                out.append("EXC " + json.dumps(e["params"]["exceptionDetails"])[:500])
            if e.get("method") == "Log.entryAdded" and e["params"]["entry"]["level"] in ("error", "warning"):
                out.append("LOG " + e["params"]["entry"]["text"])
        return out

    def drain(self):
        """Pull pending events (console messages) into self.events."""
        self.call("Runtime.evaluate", expression="1")

    def close(self):
        try: self.call("Browser.close")
        except Exception: pass
        try: self.proc.wait(timeout=5)
        except Exception: self.proc.kill(); self.proc.wait(timeout=5)
        shutil.rmtree(self.profile, ignore_errors=True)

# Replaces the native pickers with OPFS-backed handles (test-only). OPFS handles are real
# FileSystemFileHandle objects: they survive IndexedDB and support createWritable.
PICKER_STUB = r"""
(() => {
  window.__pick = { save: 'timebox.sqlite', open: 'timebox.sqlite' };
  const dir = () => navigator.storage.getDirectory();
  window.showSaveFilePicker = async (o) => (await dir()).getFileHandle(window.__pick.save, { create: true });
  window.showOpenFilePicker = async () => [await (await dir()).getFileHandle(window.__pick.open)];
})();
"""
