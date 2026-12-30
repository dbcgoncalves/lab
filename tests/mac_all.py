"""Samples, PaperFlow, Masks and Bancada Analysis on the computer, for the browser
test: reads commands, one per line. HOMEDIR holds the other repositories."""
import json, os, shutil, sys, tempfile, types
from pathlib import Path
here, repos = Path(__file__).resolve().parent, Path(os.environ["REPOS"])
sys.path[:0] = [str(here), *(str(repos / r) for r in ("samples", "paperflow", "masks", "characterization/analysis"))]
tmp = Path(tempfile.mkdtemp())
os.environ["HOME"] = str(tmp)
from fake_github import Repo, serve
repo = Repo(); srv = serve(repo)
os.environ["LABSYNC_API"] = f"http://127.0.0.1:{srv.server_address[1]}"
from samples import labsync as LS1, offline as O1
from samples.db import Store
from samples.activity import Activity
from samples.phone_views import SamplesPhone
from paperflow import labsync as LS2, library as LIB, model as M, phone_sync as O2
from paperflow.phone_views import PaperFlowPhone
from bancada_ana import labsync as LS3, offline as O3
from bancada_ana.library import Library
from bancada_ana.phone_views import Provider
from masks import engine as ME, labsync as LS4, offline as O4, pictures as MP
from masks.db import Store as MaskStore
from masks.phone_views import MasksPhone
from PIL import Image
LS1.connect("tok")
plot = str(tmp / "loop.png"); Image.new("RGB", (300, 200), "#0a8").save(plot)
st = Store(tmp / "lib", user="tester")
s1 = st.add_sample("MS1", stack_text="Ta 5 / CoFeB 1.2 / MgO 1.4", project="Pillars", next="mill", status="deposited")["id"]
st.add_sample("MS2", project="Pillars")
st.put_files([{"path": plot, "sample_id": s1, "kind": "VSM loop", "at": "2026-12-01 10:00", "preview": plot}])
app = types.SimpleNamespace(store=st, links=({}, {s1: [{"at": "2026-12-02 10:00", "type": "result", "title": "R(H)", "text": "TMR 80 %", "source": "Bancada Analysis", "path": "a/b.csv", "values": []}]}), papers={}, act=Activity(st))
sam = LS1.Sync("samples", O1.Adapter(app, SamplesPhone(app)))
p = M.default_project(); p["meta"].update(working_title="Pillars at 300 K", latex_mode=True)
p["figures"] = [dict(M.new_figure(), file=plot, title="Loop")]; p["sections"][1]["text"] = "Here $T_c$ is high."
paper = LIB.library_dir() / ("pillars" + M.FILE_SUFFIX); M.save_project(str(paper), p)
def read(): return M.load_project(str(paper))
def change(f):
    q = read(); f(q); M.save_project(str(paper), q)
pap = LS2.Sync("paperflow", O2.Adapter(PaperFlowPhone()))
lib = Library(tmp / "bancada"); lib.import_paths([repos / "characterization/analysis/tests/data"]); rows = lib.rows(); lib.set_compare([rows[0]["path"]])
ana = LS3.Sync("analysis", O3.Adapter(Provider(tmp / "bancada")))
ms = MaskStore(tmp / "masks"); arr = {"nx": 6, "ny": 6, "dx": 200, "dy": 180}
mask = ms.save({"name": "Crossed ellipses", "layers": ["Pillar"], "area": [1200, 1100], "min_feature": 0.8, "cells": [{"name": "TOP", "items": [{"type": "cell", "cell": "Element", "array": arr}]}, {"name": "Element", "items": [{"type": "ellipse", "layer": "Pillar", "w": 16, "h": 2, "rot": a} for a in (0, 90)]}]})["id"]
mapp = types.SimpleNamespace(store=ms, pictures=MP.Pictures(tmp / "mpics"), add_note=ms.add_note)
mas = LS4.Sync("masks", O4.Adapter(mapp, MasksPhone(mapp)))
for r in ms.all(): mapp.pictures.get(r["design"])       # drawn already
ALL = (sam, pap, ana, mas)
def sync_all(): return [s.once(force=True) for s in ALL] == [True] * 4 or [s.error or s.status for s in ALL]
new = LS4.Sync("newtool", O4.Adapter(mapp, MasksPhone(mapp)))       # a program that the page does not know
def sync_new(): LS4.APP_NAME = "New Tool"; r = new.once(force=True); LS4.APP_NAME = "Masks"; return r or new.error or new.status
def out(x): print(json.dumps(x), flush=True)
out({"api": os.environ["LABSYNC_API"], "link": LS1.link(), "s1": s1, "mask": mask, "wafer": next(r["wafer"] or "Unassigned" for r in rows), "n": len(rows)})
for line in sys.stdin:
    try: out({"r": eval(line)})
    except Exception as e: out({"e": repr(e)})
