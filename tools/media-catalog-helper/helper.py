#!/usr/bin/env python3
"""One fixed media catalogue, added only on an explicit application request.

Uses the documented mgu-updater Unix JSON protocol. Never edits its settings,
starts downloads, installs packages, or returns any updater state/credential.
Python 3.12 from the official mgu-python package; Linux SO_PEERCRED required.
"""
import json
import os
import re
import signal
import socket
import stat
import struct
import threading
import time
import uuid
from pathlib import Path

APP_ID = "easy_bimmer_media"
STORE_ID = "robertn_store"
CATALOG_URL = "https://raw.githubusercontent.com/DarkMuse1/idrive7-apps-ru/main/community-media/catalog.json"
SOCKET_PATH = "/dev/shm/easy-bimmer-catalog/helper.sock"
UPDATER_CONFIG = "/var/opt/mgu-updater/current/updater.conf"
MAX_CLIENT_LINE = 1024
MAX_STORE_LINE = 4 * 1024 * 1024
MAX_REGISTRY_FILES = 512
MAX_JSON = 65536
STATUS_TIMEOUT = 2.0
CONNECT_TIMEOUT = 18.0


class Unavailable(Exception):
    pass


class ProtocolError(Exception):
    pass


def result(status, message=None):
    answer = {"ok": status in ("connected", "not_connected", "connecting"), "status": status,
              "connected": status == "connected"}
    if message:
        answer["message"] = message
    return answer


def json_object(raw):
    def unique(pairs):
        d = {}
        for key, value in pairs:
            if key in d:
                raise ValueError("duplicate key")
            d[key] = value
        return d
    value = json.loads(raw, object_pairs_hook=unique,
                       parse_constant=lambda _: (_ for _ in ()).throw(ValueError("not finite")))
    if not isinstance(value, dict):
        raise ValueError("not an object")
    return value


def valid_uid(value):
    return type(value) is int and 0 < value < 65536


def _trusted_mode(st, owners, directory=False):
    if st.st_uid not in owners or st.st_mode & stat.S_IWOTH:
        return False
    if st.st_mode & stat.S_IWGRP and st.st_gid not in owners:
        return False
    return stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode)


def trusted_path(path, owners=(0,), leaf="file"):
    """Validate parents and final inode. Only root-controlled symlinks are followed.

    MainApp owns its registry; the caller's own UID is never a trusted registry
    owner. Sticky root-owned /dev/shm and /tmp are allowed only as ancestors.
    """
    p = Path(path)
    if not p.is_absolute() or ".." in p.parts:
        raise Unavailable()
    for candidate in [p, *p.parents]:
        st = candidate.lstat()
        if stat.S_ISLNK(st.st_mode):
            if candidate == p or st.st_uid != 0:
                raise Unavailable()
            continue
        if candidate == p:
            if leaf == "socket":
                if st.st_uid != 0 or not stat.S_ISSOCK(st.st_mode) or st.st_mode & stat.S_IWOTH:
                    raise Unavailable()
            elif not _trusted_mode(st, owners, leaf == "dir"):
                raise Unavailable()
        elif str(candidate) in ("/dev/shm", "/tmp"):
            if st.st_uid != 0 or not stat.S_ISDIR(st.st_mode) or not st.st_mode & stat.S_ISVTX:
                raise Unavailable()
        elif not _trusted_mode(st, owners, True):
            raise Unavailable()
    resolved = p.resolve(strict=True)
    if resolved != p:
        # A root-owned 'current' symlink is normal. Validate its target too.
        trusted_path(resolved, owners, leaf)
    return resolved


def read_trusted(path, owners=(0,), limit=MAX_JSON, optional=False, exact_mode=None):
    try:
        resolved = trusted_path(path, owners)
        fd = os.open(resolved, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
        try:
            st = os.fstat(fd)
            if not _trusted_mode(st, owners) or st.st_size > limit:
                raise Unavailable()
            if exact_mode is not None and stat.S_IMODE(st.st_mode) != exact_mode:
                raise Unavailable()
            with os.fdopen(fd, "rb", closefd=False) as f:
                data = f.read(limit + 1)
            if len(data) > limit:
                raise Unavailable()
            return data
        finally:
            os.close(fd)
    except FileNotFoundError:
        if optional:
            return None
        raise Unavailable() from None


def read_json(path, owners=(0,)):
    try:
        return json_object(read_trusted(path, owners))
    except (ValueError, UnicodeError, TypeError):
        raise Unavailable() from None


class Identity:
    """Fixed application identity from the trusted MainApp registry."""
    def __init__(self, config_path=UPDATER_CONFIG):
        self.config_path = config_path

    def config(self):
        c = {"local_conf": "/var/opt/mgu-updater/updater.local.conf",
             "oap_root": "/var/opt/public/oap", "mainapp_uid": "12201",
             "store_app": STORE_ID, "socket": "/dev/shm/mgu-updater/updater.sock"}
        def merge(raw):
            for line in raw.decode("utf-8").splitlines():
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if "=" not in line:
                    raise Unavailable()
                k, v = (s.strip() for s in line.split("=", 1))
                if k in c:
                    c[k] = v
        merge(read_trusted(self.config_path))
        local = c["local_conf"]
        if local:
            raw = read_trusted(local, optional=True)
            if raw is not None:
                merge(raw)
        try:
            uid = int(c["mainapp_uid"])
        except ValueError:
            raise Unavailable() from None
        if not valid_uid(uid) or c["store_app"] != STORE_ID:
            raise Unavailable()
        for key in ("oap_root", "socket"):
            if not Path(c[key]).is_absolute() or ".." in Path(c[key]).parts:
                raise Unavailable()
        c["mainapp_uid"] = uid
        return c

    def records(self, c):
        owner = c["mainapp_uid"]
        folder = Path(c["oap_root"]) / ("oap_" + str(owner)) / "data/apps"
        trusted_path(folder, (0, owner), "dir")
        names = sorted(folder.iterdir())
        if len(names) > MAX_REGISTRY_FILES:
            raise Unavailable()
        records = {}
        for p in names:
            if p.suffix != ".json":
                continue
            data = read_json(p, (0, owner))
            uid = data.get("userId")
            if not valid_uid(uid) or uid == owner:
                raise Unavailable()
            records[p.stem] = data
        return records

    def app_uid(self, app_id, c=None):
        c = c or self.config()
        entries = self.records(c)
        record = entries.get(app_id, {})
        uid = record.get("userId")
        cache = record.get("provisioningCache")
        if not isinstance(cache, dict) or cache.get("-enabled") != "true" or cache.get("-allowed") != "true":
            raise Unavailable()
        if not valid_uid(uid) or sum(r.get("userId") == uid for r in entries.values()) != 1:
            raise Unavailable()
        pkg = Path(c["oap_root"]) / ("oap_" + str(uid)) / "source/package.json"
        if read_json(pkg, (0, c["mainapp_uid"], uid)).get("name") != app_id:
            raise Unavailable()
        return uid

    def authorize(self, uid):
        return uid != 0 and uid == self.app_uid(APP_ID)

    def secret(self, c):
        uid = self.app_uid(STORE_ID, c)
        p = Path(c["oap_root"]) / ("oap_" + str(uid)) / "data/updater-secret"
        raw = read_trusted(p, (0, c["mainapp_uid"], uid), limit=1024, exact_mode=0o400)
        # Current mgu-updater uses crypto/rand bytes encoded as lowercase hex.
        if not re.fullmatch(rb"[0-9a-f]{32,128}", raw):
            raise Unavailable()
        return raw.decode("ascii")


class Store:
    def __init__(self, identity):
        self.identity = identity

    def call(self, operation, deadline, with_secret=False):
        c = self.identity.config()
        trusted_path(c["socket"], (0,), "socket")
        req = {"op": operation, "rid": uuid.uuid4().hex}
        if with_secret:
            req.update(type="https", url=CATALOG_URL, secret=self.identity.secret(c))
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
            conn.settimeout(max(0.01, deadline - time.monotonic()))
            conn.connect(c["socket"])
            _, uid, _ = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
            if uid != 0:
                raise Unavailable()
            conn.sendall(json.dumps(req, separators=(",", ":")).encode("ascii") + b"\n")
            buf = bytearray()
            count = 0
            while time.monotonic() < deadline:
                conn.settimeout(max(0.01, deadline - time.monotonic()))
                chunk = conn.recv(65536)
                if not chunk:
                    raise Unavailable()
                buf.extend(chunk)
                if len(buf) > MAX_STORE_LINE:
                    raise ProtocolError()
                while b"\n" in buf:
                    line, _, rest = buf.partition(b"\n")
                    buf = bytearray(rest)
                    count += 1
                    if count > 64:
                        raise ProtocolError()
                    try:
                        answer = json_object(line)
                    except (ValueError, UnicodeError):
                        raise ProtocolError() from None
                    # State broadcasts/greetings can precede the direct response.
                    if answer.get("rid") == req["rid"]:
                        if answer.get("type") not in ("state", "error"):
                            raise ProtocolError()
                        return answer
        raise Unavailable()

    def state(self, deadline):
        answer = self.call("status", deadline)
        if answer.get("type") != "state" or not isinstance(answer.get("sources"), list):
            raise ProtocolError()
        error = answer.get("catalog", {}).get("error") if isinstance(answer.get("catalog"), dict) else None
        if isinstance(error, str) and error.startswith("sources.json:"):
            raise Unavailable()
        return answer


def interpret(st):
    sources = st.get("sources")
    if not isinstance(sources, list) or type(st.get("online")) is not bool:
        raise ProtocolError()
    matches = [s for s in sources if isinstance(s, dict) and s.get("type") == "https"
               and s.get("label") == CATALOG_URL]
    if len(matches) > 1:
        raise ProtocolError()
    if not matches:
        return result("not_connected") if st["online"] else result("offline", "Internet is unavailable.")
    source = matches[0]
    answer = result("connected")
    if source.get("status") == "ok":
        answer["sourceStatus"] = "online" if st["online"] else "offline"
    elif source.get("status") == "offline" or not st["online"]:
        answer["sourceStatus"] = "offline"
    else:
        answer["sourceStatus"] = "unknown"
    # 'connected' means persistently registered, not downloaded/installed.
    if answer["sourceStatus"] == "offline":
        answer["message"] = "The source is saved. Internet is unavailable."
    elif answer["sourceStatus"] == "unknown":
        answer["message"] = "The source is saved. The Store has not verified its catalogue."
    return answer


class Service:
    def __init__(self, identity=None, store=None):
        self.identity = identity or Identity()
        self.store = store or Store(self.identity)
        self.connect_lock = threading.Lock()

    def handle(self, request, peer_uid):
        if set(request) != {"op"} or request.get("op") not in ("status", "connect"):
            return result("error", "Unsupported request.")
        try:
            if not self.identity.authorize(peer_uid):
                return result("error", "Request is not permitted.")
            if request["op"] == "status":
                if self.connect_lock.locked():
                    return result("connecting")
                return interpret(self.store.state(time.monotonic() + STATUS_TIMEOUT))
            if not self.connect_lock.acquire(blocking=False):
                return result("connecting")
            try:
                return self.connect(peer_uid)
            finally:
                self.connect_lock.release()
        except (OSError, Unavailable):
            return result("unavailable", "The Store or application identity is unavailable.")
        except (ProtocolError, ValueError, TypeError, KeyError):
            return result("error", "The Store returned an invalid response.")

    def connect(self, peer_uid):
        deadline = time.monotonic() + CONNECT_TIMEOUT
        st = self.store.state(min(deadline, time.monotonic() + STATUS_TIMEOUT))
        current = interpret(st)
        exists = any(isinstance(s, dict) and s.get("type") == "https" and s.get("label") == CATALOG_URL
                     for s in st["sources"])
        if exists or current["status"] != "not_connected":
            return current
        # Revalidate immediately before the only mutating operation.
        if not self.identity.authorize(peer_uid):
            return result("error", "Request is not permitted.")
        try:
            answer = self.store.call("source-add", min(deadline, time.monotonic() + STATUS_TIMEOUT), True)
        except (OSError, Unavailable):
            # The Store may already have saved the source before its reply was
            # lost. Confirm once with status; never repeat source-add blindly.
            fresh = self.store.state(min(deadline, time.monotonic() + STATUS_TIMEOUT))
            confirmed = any(isinstance(s, dict) and s.get("type") == "https" and s.get("label") == CATALOG_URL
                            for s in fresh["sources"])
            if not confirmed:
                raise Unavailable() from None
            return interpret(fresh)
        if answer.get("type") == "error":
            # Never repeat a possibly applied mutation. Even "already a source"
            # must be proved with a new state, not trusted as a success string.
            fresh = self.store.state(min(deadline, time.monotonic() + STATUS_TIMEOUT))
            confirmed = any(isinstance(s, dict) and s.get("type") == "https" and s.get("label") == CATALOG_URL
                            for s in fresh["sources"])
            if not confirmed:
                return result("error", "The Store refused to add the media catalogue.")
            return interpret(fresh)
        # source-add appends persistently before asynchronous catalogue checking.
        # Do not call it again after timeout, network failure or daemon restart.
        while time.monotonic() < deadline:
            state = self.store.state(min(deadline, time.monotonic() + STATUS_TIMEOUT))
            status = interpret(state)
            if status["status"] != "connecting":
                return status
            time.sleep(min(0.25, max(0, deadline - time.monotonic())))
        return result("connecting", "The Store is checking the saved source.")


class Server:
    def __init__(self, service=None, socket_path=SOCKET_PATH, group="tm_oap_app"):
        self.service = service or Service()
        self.path = Path(socket_path)
        self.group = group
        self.stop_event = threading.Event()
        self.slots = threading.BoundedSemaphore(8)
        self.listener = None
        self.inode = None

    def prepare(self):
        import grp
        if os.getuid() != 0 or not hasattr(socket, "SO_PEERCRED"):
            raise Unavailable()
        parent = self.path.parent
        try:
            parent.mkdir(mode=0o755)
        except FileExistsError:
            pass
        trusted_path(parent, (0,), "dir")
        if parent.stat().st_mode & 0o022:
            raise Unavailable()
        # systemd UMask=0077 must not prevent the application traversing this
        # root-owned directory. No application may create entries here.
        os.chmod(parent, 0o755)
        try:
            st = self.path.lstat()
        except FileNotFoundError:
            st = None
        if st is not None:
            trusted_path(self.path, (0,), "socket")
            self.path.unlink()
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            listener.bind(str(self.path))
            os.chown(self.path, 0, grp.getgrnam(self.group).gr_gid)
            os.chmod(self.path, 0o660)
            self.inode = self.path.stat().st_ino
            listener.listen(8)
            listener.settimeout(0.5)
            self.listener = listener
        except BaseException:
            listener.close()
            raise

    def client(self, conn):
        try:
            deadline = time.monotonic() + 2.0
            pid, uid, _ = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
            if pid <= 0:
                return
            data = bytearray()
            while b"\n" not in data:
                conn.settimeout(max(0.01, deadline - time.monotonic()))
                if time.monotonic() >= deadline:
                    raise ValueError()
                part = conn.recv(MAX_CLIENT_LINE + 1 - len(data))
                if not part:
                    return
                data.extend(part)
                if len(data) > MAX_CLIENT_LINE:
                    raise ValueError()
            line, _, rest = data.partition(b"\n")
            if rest:
                raise ValueError()
            try:
                request = json_object(line)
            except (ValueError, UnicodeError):
                raise ValueError() from None
            answer = self.service.handle(request, uid)
            conn.sendall(json.dumps(answer, separators=(",", ":")).encode("utf-8") + b"\n")
        except (OSError, ValueError, Unavailable):
            # Do not echo attacker-controlled requests or upstream failures.
            try:
                conn.sendall(json.dumps(result("error", "Invalid or unavailable request.")).encode("ascii") + b"\n")
            except OSError:
                pass
        finally:
            conn.close()
            self.slots.release()

    def run(self):
        self.prepare()
        try:
            while not self.stop_event.is_set():
                try:
                    conn, _ = self.listener.accept()
                except socket.timeout:
                    continue
                if not self.slots.acquire(blocking=False):
                    conn.close()
                    continue
                threading.Thread(target=self.client, args=(conn,), daemon=True).start()
        finally:
            self.listener.close()
            try:
                if self.path.lstat().st_ino == self.inode:
                    self.path.unlink()
            except FileNotFoundError:
                pass


def main():
    server = Server()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: server.stop_event.set())
    try:
        server.run()
    except (OSError, Unavailable, KeyError):
        print("Media catalogue helper could not start.", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
