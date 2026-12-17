# Trade Journal

A private trading journal that runs on your own PC. Log trades, save chart
screenshots, and see your P&L, entry sessions and progress over time.

Your data never leaves your computer. There is no account, no subscription and
nothing to install beyond Python.

## Set up on Windows (once)

1. Install [Python 3](https://www.python.org/downloads/) (tick **Add python.exe to PATH**)
   and [Git](https://git-scm.com/download/win), if you do not have them.
2. Open PowerShell and run:

   ```powershell
   cd $HOME\Documents
   git clone https://github.com/ET05-code/Trade-Journal.git
   ```

3. Open `Documents\Trade-Journal` and double-click **`start.bat`**.
   Your browser opens the journal. Keep the black window open while you use it.

Optional: double-click `create-desktop-shortcut.bat` to start it from your desktop.

To look around first, double-click **`start-demo.bat`**. It opens a sample journal
with made-up trades, kept apart from your real one.

On macOS or Linux, run `./start.sh`.

## Update

Close the journal, double-click **`update.bat`** (or run `git pull`), then start it again.

## What is inside

| Page | What it shows |
| --- | --- |
| Dashboard | Net P&L, win rate, profit factor, expectancy, R, drawdown, balance curve, daily P&L, entry sessions, goals |
| Trades | Every trade, with search, sorting, CSV import and export |
| Calendar | P&L per day and week; click a day to write your plan, review and lesson |
| Analytics | Results by session, weekday, hour, symbol, setup, mistake, emotion, plan and time held |
| Journey | All-time curve, milestones, month by month, and your collected lessons |
| Charts | Every saved screenshot in one place |
| Settings | Currency, time zone, accounts, goals, sessions, your lists, backup and restore |

The period buttons (today, week, month, 30 or 90 days, year, all, custom) and the
symbol, session and setup filters recalculate the figures for that selection.

## Logging a trade

- Press **N**, or click **New trade**.
- Copy your chart (in TradingView: camera icon, then *Copy chart image*) and press
  **Ctrl+V**. You can also drag image files in.
- P&L is `(exit − entry) × quantity × value per point − fees`, reversed for shorts.
  The result is in the instrument's quote currency. If your account uses a different
  currency, or the pair is quoted in something like JPY, type the figure from your
  broker into **Broker P&L** and it is used instead.
- **R** is net P&L divided by the money risked (from your stop loss, or typed in).

## Sessions

Asia, London and New York are detected from the entry time and follow daylight
saving. Where they overlap, the one listed higher in Settings wins (New York,
then London, then Asia). Change the hours or add your own, such as an Indian
market session with the time zone `Asia/Kolkata`; put it at the top so it wins.

## Your data and backups

Everything is in the `data` folder: `journal.db` and your screenshots in `charts`.
Git ignores that folder, so your trades are never pushed to GitHub and pulling an
update never overwrites them.

- **Settings → Download backup** saves everything as one zip. Keep a copy off this PC.
- A daily copy of the database (not the images) is kept in `data/backups`.
- Deleted screenshots move to `data/trash`.

## For development

No build step and no third-party packages.

```
server.py          starts the app
journal/           local web server and storage (Python standard library)
web/               the interface (plain HTML, CSS and JavaScript)
web/js/core.js     P&L, sessions, statistics and CSV logic
tests/             python -m unittest discover tests
                   node --test tests/core.test.mjs      (needs Node 20+)
```

Fonts in `web/fonts` are IBM Plex and Bricolage Grotesque, under the SIL Open Font License.
