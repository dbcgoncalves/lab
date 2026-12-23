"""Runs a program's own iPhone pages inside the iPhone.

The computer sends a snapshot: the program's page code and its data. This
file puts both in the browser's memory, applies the entries that the
computer has not received yet, and draws pages with the same code as the
live iPhone page. Nothing here is specific to one program.
"""
import base64
import importlib
import json
import os
import shutil
import sys
import types

import js

ROOT = "/lab"
_dbs = {}               # path -> number of the open sql.js database


# ------------------------------------------------------------------ sqlite3
class Row:
    __slots__ = ("_c", "_v")

    def __init__(self, cols, values):
        self._c, self._v = cols, values

    def keys(self):
        return list(self._c)

    def __getitem__(self, k):
        if isinstance(k, str):
            try:
                return self._v[self._c.index(k)]
            except ValueError:
                raise IndexError(k) from None
        return self._v[k]

    def __iter__(self):
        return iter(self._v)

    def __len__(self):
        return len(self._v)


class Cursor:
    def __init__(self, rows, count=-1):
        self._rows, self.rowcount, self._i = rows, count, 0

    def fetchone(self):
        if self._i >= len(self._rows):
            return None
        self._i += 1
        return self._rows[self._i - 1]

    def fetchall(self):
        out, self._i = self._rows[self._i:], len(self._rows)
        return out

    def __iter__(self):
        return iter(self.fetchall())


class SqlError(Exception):
    pass


class Connection:
    """The part of sqlite3 that the programs use, on top of sql.js."""

    def __init__(self, path):
        path = str(path)
        if path not in _dbs:
            data = b""
            if os.path.exists(path):
                with open(path, "rb") as fh:
                    data = fh.read()
            _dbs[path] = js.labOpen(base64.b64encode(data).decode())
        self._db, self.row_factory = _dbs[path], None

    def execute(self, sql, args=()):
        res = json.loads(js.labQuery(self._db, sql, json.dumps(list(args))))
        if "error" in res:
            raise SqlError(f"{res['error']} in: {sql[:120]}")
        rows = res["rows"]
        rows = [Row(res["cols"], r) for r in rows] if self.row_factory else \
            [tuple(r) for r in rows]
        return Cursor(rows, res["changed"])

    def executemany(self, sql, many):
        for args in many:
            self.execute(sql, args)
        return Cursor([])

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def commit(self):
        pass

    rollback = close = commit


def _sqlite():
    m = types.ModuleType("sqlite3")
    m.connect = lambda path, *a, **k: Connection(path)
    m.Row, m.Connection = Row, Connection
    m.Error = m.OperationalError = m.DatabaseError = m.IntegrityError = SqlError
    return m


def _absent(name):
    """A module that does not exist on a phone (windows, for example)."""
    m = types.ModuleType(name)
    m.__path__ = []
    m.__getattr__ = lambda n: type(n, (), {})
    return m


sys.modules["sqlite3"] = _sqlite()
for _n in ("tkinter", "tkinter.ttk", "tkinter.font", "tkinter.filedialog",
           "tkinter.messagebox"):
    sys.modules[_n] = _absent(_n)
    if "." in _n:
        setattr(sys.modules["tkinter"], _n.split(".")[1], sys.modules[_n])


# ----------------------------------------------------------------- programs
class Program:
    def __init__(self, app, snap):
        self.app, self.snap = app, snap
        base = f"{ROOT}/{app}"
        shutil.rmtree(base, ignore_errors=True)
        pkg = snap["package"]
        for path in [p for p in _dbs if p.startswith(base + "/")]:
            js.labClose(_dbs.pop(path))
        for kind, files in (("code/" + pkg, snap["code"]), ("data", snap["data"])):
            for name, b64 in files.items():
                p = f"{base}/{kind}/{name}"
                if ".." in name.split("/"):
                    raise ValueError(name)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, "wb") as fh:
                    fh.write(base64.b64decode(b64))
        os.makedirs(base + "/data", exist_ok=True)
        for m in [m for m in sys.modules if m == pkg or m.startswith(pkg + ".")]:
            del sys.modules[m]
        sys.path[:] = [base + "/code"] + [p for p in sys.path if p != base + "/code"]
        importlib.invalidate_caches()
        for m in snap.get("absent", ()):
            sys.modules[f"{pkg}.{m}"] = _absent(f"{pkg}.{m}")
        self.offline = importlib.import_module(f"{pkg}.{snap.get('offline') or 'offline'}")
        self.phone = self.offline.open_phone(base + "/data", snap.get("user") or "")
        self.phone.editing = callable(getattr(self.phone, "post", None))
        try:
            self.css = importlib.import_module(pkg + ".phone").CSS
        except Exception:  # noqa: BLE001
            self.css = ""


_open = {}


def boot(app, snapshot, ops):
    """Open a program from its snapshot, with the waiting entries applied."""
    _open[app] = p = Program(app, json.loads(snapshot))
    failed = {}
    for op in json.loads(ops):
        try:
            why = p.offline.apply(p.phone, op)
        except Exception as exc:  # noqa: BLE001
            why = str(exc) or type(exc).__name__
        if why:
            failed[op["id"]] = why
    return json.dumps({"css": p.css, "failed": failed})


def render(app, path, query):
    p = _open[app]
    q = json.loads(query)
    title, body = p.phone.render(path, q)
    head = getattr(p.phone, "head", lambda a, b: "")(path, q)
    return json.dumps({"title": title, "body": body, "head": head})


def trusted(app, script):
    """The script is part of the program's code, not something in its data."""
    pkg = _open[app].snap["package"]
    tag = f"<script>{script}</script>"
    for name, m in list(sys.modules.items()):
        if name == pkg or name.startswith(pkg + "."):
            for v in list(vars(m).values()):
                if isinstance(v, str) and (v == script or tag in v):
                    return True
    return False


def act(app, path, form, op_id, at):
    """Something typed on the phone: apply it here, and give back the entry
    that has to reach the computer (None when it was refused)."""
    p = _open[app]
    form = json.loads(form)
    p.phone.page = None
    op = {"id": op_id, "at": at, "path": path, "form": form,
          "base": p.offline.base(p.phone, path, form)}
    why = p.offline.apply(p.phone, op)
    # a program may answer with a page, a question for example: nothing was saved
    page = p.phone.page if why else None
    return json.dumps({"op": None if why else op, "why": why or "",
                       "page": page and {"title": page[0], "body": page[1]},
                       "go": p.offline.after(p.phone, op)})


def file(app, key):
    """A picture that is in memory, as base64, or the name of the stored one."""
    p = _open[app]
    path = p.phone.file(key)
    if path and os.path.isfile(path):
        with open(path, "rb") as fh:
            return json.dumps({"b64": base64.b64encode(fh.read()).decode(),
                               "name": os.path.basename(path)})
    return json.dumps({"blob": p.snap.get("blobs", {}).get(key), "name": key})
