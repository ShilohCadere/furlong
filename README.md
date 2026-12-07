<p align="center">
  <img src="static/furlong-bear.svg" alt="Furlong polar bear" width="120">
</p>

# Furlong

I started Furlong while planning a trip for four adults. I had hotel links, flight quotes, and notes in different places, and every route change meant figuring out which dates and prices still applied. I wanted to compare two versions of the same trip without rebuilding the whole thing.

**[Try Furlong at gofurlong.com](https://gofurlong.com/)** · Built by Shiloh Cadere under Cadere Productions.

The live app runs on Render. The code for that version is on [`feature/saved-options-panel`](https://github.com/ShilohCadere/furlong/tree/feature/saved-options-panel). GitHub opens to `main`, which has an earlier version.

## What it does

- Plan a trip by stop and day, including how you’ll get from one place to the next.
- Save places, stays, and activities while you’re still deciding what to do with them.
- Compare routes with different dates, quotes, and selections. You can consider the same hotel in two routes without picking it for both.
- Track estimates, bookings, and payments separately. If you leave a price blank, it stays unknown instead of counting as zero.
- Try budget changes without changing the plan you’ve saved.

Furlong records booking details, but you still book with the airline, hotel, or other provider.

## My role

I led the design and tested the app while planning the trip. I used AI to help implement changes, then tested them against what I actually needed to do. For example, the Add Ideas form was asking me for fields that didn’t make sense for some ideas. I changed the requirements so you pick what kind of idea you’re adding first, and the form shows the fields that fit.

## How it’s built

Furlong uses Python, Flask, and SQLite on the server, with JavaScript, HTML, and CSS in the browser. The browser keeps a local working copy in IndexedDB. If two edits touch the same field, the app flags the conflict rather than quietly overwriting one. Trip data is scoped to the signed-in account; the sync is for that account, not shared trip editing.

## Run it locally

Use Python 3.12. You’ll also need Node.js if you want to run the JavaScript tests.

```bash
git clone --branch feature/saved-options-panel https://github.com/ShilohCadere/furlong.git
cd furlong
python -m venv .venv
```

Activate the virtual environment with `source .venv/bin/activate` on macOS or Linux, or `.\.venv\Scripts\Activate.ps1` in Windows PowerShell. Then run:

```bash
python -m pip install -r requirements.txt
python app.py
```

Open <http://127.0.0.1:5000>. The app creates a local SQLite database on startup. The local server is for development; see [DEPLOYMENT.md](DEPLOYMENT.md) for hosting and backups.

## Run the tests

```bash
python -m pip install pytest
python -m pytest -q
node --test tests/*.test.js
```

The tests cover things I don’t want to break while changing the planner: account boundaries, separate route choices, date shifts, cost calculations, and preserving saved work.

## Support and license

If something breaks in the live app, email [support@gofurlong.com](mailto:support@gofurlong.com). Tell me what you were trying to do and what happened.

[MIT License](LICENSE)
