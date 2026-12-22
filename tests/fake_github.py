"""The few GitHub calls that the sync uses, in memory, for tests."""
import base64, hashlib, json, re, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Repo:
    def __init__(self):
        self.blobs, self.trees, self.commits, self.head = {}, {}, {}, None
        self.lock, self.private, self.down = threading.RLock(), True, False

    def blob(self, b):
        s = hashlib.sha1(b"blob %d\0" % len(b) + b).hexdigest(); self.blobs[s] = b; return s

    def tree(self, files):
        s = hashlib.sha1(json.dumps(files, sort_keys=True).encode()).hexdigest(); self.trees[s] = files; return s

    def commit(self, tree, parents):
        s = hashlib.sha1(f"{tree}{parents}{len(self.commits)}".encode()).hexdigest()
        self.commits[s] = (tree, parents); return s

    def files(self):
        return self.trees[self.commits[self.head][0]] if self.head else {}

    def call(self, method, path, body):
        with self.lock:
            return self._call(method, path, body)

    def _call(self, method, path, b):
        if path == "": return 200, {"private": self.private, "permissions": {"push": True}}
        if path == "/git/ref/heads/main":
            return (200, {"object": {"sha": self.head}}) if self.head else (409, {"message": "Git Repository is empty."})
        if m := re.match(r"/git/trees/(\w+)\?", path):
            t = self.trees[self.commits[m[1]][0]]
            return 200, {"tree": [{"path": p, "type": "blob", "sha": s} for p, s in t.items()]}
        if (m := re.match(r"/git/blobs/(\w+)$", path)) and method == "GET": return 200, self.blobs[m[1]]
        if path == "/git/blobs": return 201, {"sha": self.blob(base64.b64decode(b["content"]))}
        if path == "/git/trees":
            t = dict(self.trees[self.commits[b["base_tree"]][0]])
            for x in b["tree"]:
                if x["sha"] is None:
                    if x["path"] not in t: return 422, {"message": "GitRPC::BadObjectState"}
                    t.pop(x["path"])
                else: t[x["path"]] = x["sha"]
            return 201, {"sha": self.tree(t)}
        if path == "/git/commits": return 201, {"sha": self.commit(b["tree"], b["parents"])}
        if path == "/git/refs/heads/main" and method == "PATCH":
            if not b.get("force") and self.head not in self.commits[b["sha"]][1]: return 422, {"message": "not a fast forward"}
            self.head = b["sha"]; return 200, {}
        if (m := re.match(r"/contents/(.+)$", path)) and method == "PUT":
            t = dict(self.files())
            if m[1] in t: return 422, {"message": '"sha" wasn\'t supplied.'}
            t[m[1]] = self.blob(base64.b64decode(b["content"]))
            self.head = self.commit(self.tree(t), [self.head]); return 201, {}
        return 404, {"message": "Not Found"}


def serve(repo, port=0):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def go(self):
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n)) if n else None
            if repo.down:
                self.connection.close(); return
            code, res = repo.call(self.command, re.sub(r"^/repos/[^/]+/[^/]+", "", self.path), body)
            data = res if isinstance(res, bytes) else json.dumps(res).encode()
            self.send_response(code); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
        do_GET = do_PUT = do_POST = do_PATCH = go
    s = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s
