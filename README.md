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

A new program needs no change here: its name comes with its data. `NAMES` in
`app.js` only sets the order on the first page.

Rules for safety (`tests/attack.js` tries to break them):

- No script inside a page of a program can run (`Content-Security-Policy` in
  `index.html`). `app.js` runs only scripts that are in the program's own code.
  So never write `onclick=` or similar in a page: use a `data-` attribute and a
  listener in the script of the page.
- Only connection codes for the repository `lab-data` are accepted.

Tests (they need Playwright and the Python package `cryptography`):

- `RUNSHEET=../runsheet PY=python3 node tests/e2e.js`: Runsheet
- `REPOS=.. PY=python3 node tests/e2e_all.js`: Samples, PaperFlow, Masks and
  Bancada Analysis on one page
- `REPOS=.. PY=python3 node tests/attack.js`: attacks on the page
