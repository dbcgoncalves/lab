# Lab

A web page that opens my lab programs on the iPhone while the computer is off.
It holds no data: it reads an encrypted copy from a private repository, with a
key that never leaves the computer and the phone.

- `app.js`: storage on the phone, encryption, sync, navigation
- `engine.py`: runs a program's own pages (their code comes with the data)
- `sw.js`: keeps the page on the phone. **Change `VERSION` with every release.**
- `vendor/`: [Pyodide](https://github.com/pyodide/pyodide) 0.29.5 (MPL-2.0) and
  [sql.js](https://github.com/sql-js/sql.js) 1.17.0 (MIT), unchanged except for
  `pyodide-lock.json`, which lists no extra packages

Tests (they need Playwright and the Python package `cryptography`):

- `RUNSHEET=../runsheet PY=python3 node tests/e2e.js`: Runsheet
- `REPOS=.. PY=python3 node tests/e2e_all.js`: Samples, PaperFlow and Bancada
  Analysis on one page
