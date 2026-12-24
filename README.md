# Archivelamp

A viewer for Instagram data exports. Open the zip you downloaded from Instagram and read, search and sort what is in it. Everything runs in your browser, and nothing is uploaded.

*An independent project, not made or endorsed by Instagram or Meta.*

## What you can see

- **People:** who doesn't follow you back, who you are most in contact with, requests, and your history with each person
- **Messages:** every chat, with search and photos, reply times, words, reactions, shared posts and calls
- **Activity:** likes grouped by account or topic, saved posts, comments, and the posts themselves if you allow Instagram to load
- **About you:** profile, devices, logins and places, and the companies that shared data about you
- **Timeline:** any day, month or year, your habits, and firsts and records
- **Charts:** over 100 ready-made charts, a chart builder with grouping and filters, and side-by-side comparisons. Select part of a chart to see the records behind it

Lists can be filtered, grouped, sorted and saved as CSV, and charts can be saved as pictures. You can also compare two exports to see who stopped following you.

## Get your export

In Instagram, go to **Accounts Centre › Your information and permissions › Download your information**. Choose **JSON** and **All time**.

## Run it on your computer

You need Python 3.10 or newer. There is nothing to install.

```
python main.py
```

On Windows you can also double-click `start.bat`.

## Privacy

- Python runs inside the browser tab, using [Pyodide](https://pyodide.org). The export never leaves the device.
- No cookies, no browser storage, no analytics. Closing or reloading the page erases the data.
- Instagram is contacted only if you choose to show posts or open a link.

## Limits

- Topics are guessed from English and Romanian words, because Instagram does not export categories.
- Sessions are estimates: actions less than half an hour apart count as one. Time spent only looking is not in the export.
- The age of a post is worked out from its link.
- Chats are matched to accounts by name, so a match can be missing or wrong.
- Firefox's Strict mode and ad blockers can stop posts from loading. The app then offers to open them in a small window.
- Files of any size can be opened, because they are read from the zip in small pieces. The entries themselves are kept in memory: 1.9 million used about 525 MB. If an export has more than a browser tab can hold, the rest is still shown under “All files”.

## Development

```
python -m unittest discover tests
```

| Path | Purpose |
|---|---|
| `viewer/*.py` | Reads and queries the export. Runs in the browser, except `server.py` and `site.py` |
| `viewer/static/` | The page, in plain JavaScript |
| `build.py` | Makes the `dist` folder for hosting |

The app's name and security headers are in `viewer/site.py`. After changing them, run `python build.py --host-files`.


## Licence

The app's own code is under the [MIT licence](LICENSE). The included software in `viewer/static/pyodide/` keeps its own licences, listed in [licenses.txt](viewer/static/licenses.txt).

Instagram is a trademark of Meta Platforms, Inc.
