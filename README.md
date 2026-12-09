# Campus Lost & Found

A local CMS22202 Software Engineering prototype for MD Fahim Hossain, Faimul Islam Pabel and Abdul Hakim. The board supports lost and found reports, optional item photos, search by item name, type and category filters, item details, and report resolution by its author.

## Run in Windows

1. Extract the ZIP and open the inner `campus-lost-and-found` folder in VS Code. The folder contains `app.py`.
2. Choose **Terminal → New Terminal** and enter `py -3 app.py`. If Windows cannot find `py`, try `python app.py`. Python 3.9 or later is required. No pip packages are needed.
3. Leave the terminal open and visit http://127.0.0.1:8000 in Edge or Chrome. Press **Ctrl+C** in the terminal to stop the server.

If the previous version is running on port 8000, stop it first. To run both versions, enter `$env:LOST_FOUND_PORT = "8001"` in the new PowerShell terminal before starting this version, then open http://127.0.0.1:8001.

## Team accounts

Browse and search without signing in. To submit or manage reports, use one of the local team accounts below.

| Name | Student ID | Password |
|---|---|---|
| Fahim | `FAHIM01` | `CampusFahim41!` |
| Fahimul | `FAHIMUL02` | `CampusFahimul62!` |
| Hakim | `HAKIM03` | `CampusHakim83!` |

Each report stays linked to the ID that created it. Older accounts are disabled; their existing reports remain browse-only. A shared campus service would need institutional authentication and a photo moderation policy.

## Update an existing Premium installation

Stop the old server with **Ctrl+C**. Extract this ZIP into a separate folder. Copy its `app.py` and `static` folder into the Premium project folder you already use, replacing the corresponding files. The database in that folder keeps your existing reports. Start the server again, refresh the browser, and sign out of any previously signed-in account before trying a new ID.

If the three team IDs already work, copy the updated `static/index.html` and `static/app.js` into your current project's `static` folder and refresh the browser. The account button displays the signed-in student's name.

## Live walkthrough

1. Click **Report an item**, sign in, and create a fictional Found report with an optional JPEG, PNG or WebP photo up to 2 MB. The form shows a preview and resizes the image before storing it as JPEG.
2. Try a partial item name, then select **Found** and a matching category. **View details** to see the full description and photo. Open **My Reports** and resolve the report.
3. Refresh the page, search for the item and check that the status and photo remain. Sign out and use the another team account to check that the report is visible and its resolve button is unavailable.
4. Check that the board and report form fit a phone viewport and that keyboard focus stays visible. The homepage respects the operating system's reduced-motion setting and also offers a pause button.

## Saved reports and the previous version

SQLite creates `items.sqlite3` on first startup. A new database starts empty. It stores new reports, photos and their ownership in the same local file.

To retain the previous version's items, **stop both servers**, then copy the original `items.sqlite3` into this project's folder **before running this version for the first time**. Keep the original as your backup. This app automatically adds the photo and ownership fields to the copied database. Existing reports remain searchable with their previous statuses. Because they predate sign-in and lack an owner, they are browse-only. Any reports submitted in this version are assigned to the account that created them.

## Source files

| File | Responsibility |
|---|---|
| `app.py` | Local HTTP app, account sessions, validation, ownership, SQLite and photo delivery |
| `static/index.html` | Board and accessible form dialogs |
| `static/style.css` | Responsive layout, visible focus and reduced-motion styles |
| `static/app.js` | Sign-in, photo preview, search and filters, and report actions |
| `static/hero.webp` | Original generated still-life artwork |

The prototype and hero artwork were created with AI assistance. Before submitting the upgraded version, record the team's review and actual contributions, agree the expanded scope with the teaching team, and refresh the report, slides and test evidence against this version.

## Ultimate edition
Run `python app.py` as before. Private messages are local inbox messages (refresh to see updates). Timeline dates are recorded for new events; older history is incomplete. Collection passes are issued by the report owner/admin before physical handover; the claimant displays a QR or shares its code, which the owner/admin enters to confirm collection. CSV opens in Excel; print to PDF prints the current board. Profile photos accept JPEG. QR library is bundled with its license. This remains a local coursework application, not a production deployment. Starting item records are illustrative. Reviews are submitted by signed-in users and show their account name, optional avatar and submission date.

## Local test results

- Startup passed: `python app.py` served the homepage at `http://127.0.0.1:8000` in Microsoft Edge on Windows.
- Search passed: searching for `umbrella` returned one matching report, **Black Umbrella**.
- Known issue: some existing **Silver key ring** reports show a broken image.
## Premium design update

The interface now uses a navy and gold glass theme (`static/premium.css` and `static/premium.js`, loaded after the original files). The large hero box tilts with the mouse, sections fade in on scroll, and item cards use library-style photos from `static/item-images/*.jpg`. Animations stop for users who turn on reduced motion. No database changes are needed.
