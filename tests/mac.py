"""The computer's side for the browser test: reads commands, one per line."""
import json, os, sys, tempfile
from pathlib import Path
here = Path(__file__).resolve().parent
sys.path[:0] = [str(here), os.environ["RUNSHEET"], os.path.join(os.environ["RUNSHEET"], "tests")]
tmp = Path(tempfile.mkdtemp())
os.environ["HOME"] = str(tmp)
from fake_github import Repo, serve
repo = Repo(); srv = serve(repo)
os.environ["LABSYNC_API"] = f"http://127.0.0.1:{srv.server_address[1]}"
from runsheet import labsync as LS, offline as OFF
from runsheet.db import Store
from runsheet.phone_views import RunsheetPhone
import example_library
st = Store(tmp / "lib", user="tester"); example_library.load(st)
run = next(r for r in st.runs() if r["name"].startswith("Example"))
LS.connect("tok"); phone = RunsheetPhone(st)
sync = LS.Sync("runsheet", OFF.Adapter(st, phone))
def out(x): print(json.dumps(x), flush=True)
out({"api": os.environ["LABSYNC_API"], "link": LS.link(), "run": run["id"], "steps": [s["id"] for s in st.steps(run["id"])]})
for line in sys.stdin:
    try: out({"r": eval(line)})
    except Exception as e: out({"e": repr(e)})
