# PathGrid – Accessible Indoor Navigation

Accessible indoor navigation PWA for campuses, hospitals and malls. Visitors scan a QR code and get step-by-step,
wheelchair-aware directions to any room, on any floor, in any building of the site — no login, works offline.

Live: https://pathgrid-573.web.app

## What it does

**For visitors (no login)**
- Route planner with start/destination, **Find a place** search (name, room number, category, department, keywords),
  **Nearest restroom / Nearest exit**.
- Multi-floor and **multi-building** routes with turn-by-turn directions ("Leave Engineering Complex at Main Entrance and
  walk 120 m to Library, East Door").
- **Wheelchair Mode** avoids stairs, steps and out-of-service elevators.
- QR links: `?building=ID&start=NODE` ("you are here") and `?building=ID&to=NODE` ("directions to"); **Share directions**.
- Live updates when facilities change; offline-capable PWA.

**For admins (`/admin`)**
1. **Upload a floor plan** per floor (PNG/JPEG/WebP; compressed in the browser and stored in Firestore).
2. **Calibrate the scale** by measuring a known length — all distances become metres.
3. **Scan the floor plan**: walkways, rooms with their doors, and entrances are detected automatically; review the teal
   preview and **Accept** (one undo step).
4. **Label places** quickly (name + Enter, quick type/category buttons) and add room numbers, departments, keywords.
5. **Link floors** with suggested stair/elevator links; set floor-change costs.
6. **Campus**: group buildings and list the walking connections between them.
7. **QR Codes**: print "You are here" and "Directions to" codes; toggle out-of-service elevators on the Dashboard.

## Develop

The React app lives in [`pathgrid/`](pathgrid/).

```bash
cd pathgrid
npm install
npm start                # dev server (Tailwind watcher + react-scripts)
npm test                 # Jest (unit + UI)
npm run build            # production build
npm run test:rules       # Firestore rules on the emulator (Firebase CLI + Java 21+)
```

Without `REACT_APP_FIREBASE_*` variables (see `pathgrid/.env.example`) the app runs on bundled sample data and the admin
portal offers a **demo mode** whose changes stay in the browser tab.

## Automatic checks (CI)

Every pull request and every push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml) on GitHub:

- **Tests, lint and build:** all Jest tests, ESLint with no warnings allowed, the production build and its **speed budget** (`npm run check:size`: the gzip size of what visitors download first, and of every lazy-loaded chunk, must stay under the limits in [`pathgrid/bundle-budget.json`](pathgrid/bundle-budget.json)).
- **Firestore rules tests:** the security rules tests, run in the Firebase emulator.

A pull request shows a green check when both pass. Merge only when it is green.

## Publishing changes

Visitors see the **published version** of a building, not the map admins are editing.

1. **Edit and save as usual** in the Map Editor. Saved changes are a draft that visitors don't see yet; the editor shows "Saved but not published".
2. **Publish:** on the Dashboard's **Publish** card, optionally say what changed, then press **Publish changes**. Visitors' maps update at once.
3. **Version history:** every publish is kept. **Restore** makes an older version live again and loads it back into the Map Editor.

A building that has never been published is shown to visitors as it is edited, which was the behaviour before publishing existed. Floor plan images are not versioned: a restored version uses the current image of each floor.

**Fast loading:** publishing also saves the whole version as one compressed *visitor pack* (`building_packs/{building}__v{n}`), so a visitor's phone loads a building with one read instead of one per floor, and a campus loads all its buildings side by side. Packs never change after they are written, so they cannot go out of date. Buildings published before packs existed still work (visitors read the version documents); publish again, or restore the current version, to give them a pack.

**Use without internet:** visitors can choose **Save for offline use** at the bottom of the route planner. The whole campus (every building's published map, its floor plan images and the outdoor site map; or just the building when it is in no campus) is stored on the phone in IndexedDB (`pathgrid-offline`), read through the visitor packs above. Whenever the phone is offline, or Firestore cannot answer, the map opens from that saved copy, and temporary closures saved with it still start and end on time. While online, a saved copy that no longer matches the live map (new version, closures, campus changes) updates itself automatically. **Remove saved map** frees the space again.

## Closures and notices

The Dashboard's **Closures & notices** card closes an elevator or a corridor for a while, or shows visitors a notice about a place or the whole building (for example "Library closed today for an event").

- **Live at once:** closures apply to visitors immediately, with no publishing needed.
- **Routes avoid them:** routes go around closed elevators and paths, and a notice about a visitor's destination is pointed out to them.
- **They end on their own:** after the chosen last day a closure is no longer applied, and nothing needs switching back on. **End now** stops one early.

## Problem reports

Visitors can press **Report a problem** in the top bar. They say what went wrong, optionally pick the place they chose and leave an email or phone number. No sign-in is needed.

- **The Reports inbox:** reports appear in the admin **Reports** page, newest first, and can be marked in progress or resolved. **Show in editor** opens the reported place.
- **Who sees what:** super admins see every report, and editors see only reports about their own buildings.
- **Abuse limits:** the database rules accept only small, strictly shaped reports stamped with the server time, and each device can send a few reports per hour.

## Landmark directions

Directions name places along the way, for example "Turn right at the Cafeteria toward Security Office" or "Continue straight to Hallway 1-C, passing the Accessible Restroom on your right".

- **Which places:** a landmark is a named place connected directly to a point on the route, but not on the route itself. Distinctive names are preferred over numbered rooms, and the same landmark isn't used twice in a row.
- **Left or right:** this is worked out from the walking direction.
- **Making landmarks work:** connect each room to the corridor point outside its door in the Map Editor, and give it a clear name.

## Route and display options

Under **More options** in the route planner, visitors can choose:

- **Avoid stairs when possible:** lifts and ramps are preferred, and stairs are used only when there's no other way. This is a softer choice than **Wheelchair accessible route**, which never uses stairs.
- **Fewer turns:** a simpler route to follow, even if it's a little longer.
- **Larger text:** the whole interface is 25% larger.
- **High contrast:** darker text.

The choices are remembered on the device. Distances and times always show the real route length.

## Sign kit

On **QR Codes → Print a sign kit**, choose what to print:

- **"You are here" signs:** one for each entrance, lift, staircase or other place type you tick, on one floor or all floors.
- **"Directions to" posters:** one for each destination you tick.

Then choose the size: a full A4 page, or half a page with two per sheet. **Open … to print** shows the signs. Use **Print or save as PDF**, and in the print window choose A4, "Margins: none" and "Background graphics".

Each sign has a large QR code (high error correction, so it still scans when scuffed), the place name and floor, short instructions, and the web address for anyone who can't scan.

## Usage numbers

The admin **Usage** page shows how visitors use a building's map over the last 7 or 30 days:

- routes found, navigation started, QR signs scanned and routes that failed;
- **searches that found nothing**: places that are missing, or named differently from what visitors type;
- top searches, routes that couldn't be found, and scans per sign.

**Privacy:** only counts are stored (`usage_counts` in Firestore). There's no account, device ID or time of day. Search text that looks like an email address or phone number is never recorded, and each phone counts a thing once per visit. The security rules let anyone add exactly 1 to a counter of an existing building, and only that building's admins can read them. The Help page tells visitors about this.

## Room details from a spreadsheet

On the Dashboard's **Room details from a spreadsheet** card:

1. **Download current details.** This gives every place's floor, ID, name, room number, category, department, keywords and whether it's hidden.
2. **Edit the file** in Excel or Google Sheets and save it as CSV.
3. **Upload edited file.** Every change is listed per place, along with rows that couldn't be used, before anything is saved.
4. **Save.** The changes become part of the draft; publish them on the Dashboard to show visitors.

How the file is read:

- **Matching:** rows find their place by ID, otherwise by room number, otherwise by name. A value shared by several places is never guessed.
- **Blank cells:** a blank cell clears that detail; a column left out keeps it as it is. A blank name is never applied.
- **Categories:** the label, part of it, or an everyday word all work, for example "Cafeteria" for *Restaurant / café*.
- **Keywords:** separate them with ";".

## Floor alignment and campus health

**Floor alignment.** Each floor's plan starts at its own corner, so floors scanned from differently cropped pages may not line up. On every floor above the lowest, the Map Editor's **Line up with Floor N** panel shows:

- **a suggested shift**, from stairs and lifts already linked, or by matching stairs and lifts to the floor below;
- **Apply suggestion**, or a shift entered by hand;
- **Show Floor N underneath**, to check the result by eye.

The lowest floor anchors the building grid and is never shifted. Stair and lift link suggestions, the route search and Map health all use the shift. Map health warns about a floor that looks shifted, reporting only the first wrong floor in a stack.

**Campus health.** The Campus page checks the campus as you edit it:

- buildings visitors can't reach from the rest of the campus;
- buildings with no step-free route;
- campus-map doors whose entrance was deleted;
- loose or separate outdoor paths;
- closed connections.

## Find my class

On the Dashboard's **Find my class (timetable)** card, upload the building's timetable as a CSV file. There's a template to download; the columns are course code, course title, room, day, start and end.

- **Room matching:** each room is matched to a place on the map by room number or name. A preview lists any rooms or rows that couldn't be used before you save.
- **Search:** visitors type a course code (for example "CSE 101") or a course title in **Find a place**. They see the class running now or next, and choosing it sets that room as the destination.

## Admins and roles

Signing in is not enough to change anything: the Firestore rules check the account's role.

| Role | Can |
|---|---|
| **Super admin** | Everything: every building and campus, deleting them, choosing editors, and the **Admins** page (add admins, change roles, remove access, activity log). |
| **Editor** | Only the buildings and campuses that list them as an editor (chosen by a super admin), plus buildings and campuses they create. Cannot delete them or manage admins. |

- **The first super admin** is created by hand in the Firebase console. Create a document `admins/{their Auth uid}` with the field `email` (and optionally `role: "super"`). Admin entries without a `role` are super admins, so admins added before roles existed keep full access. An `admin: true` custom claim also makes a super admin.
- **Adding more admins:** use the Admins page.
  - For a new email address, an account is created and Firebase emails a link to set the password. This needs the Email/Password sign-in provider turned on.
  - For an address that already has an account, an invitation is stored. It is accepted automatically the next time that person signs in with a verified email address.
- **Activity log:** every change made through the admin portal is written to `activity` in the same batch as the change. Only super admins can read it, and nobody can edit or delete entries.

## Abuse protection (App Check)

Firebase App Check makes Firestore accept requests only from this web app, so scripts and other sites cannot read or flood the database with the project's public config. It checks visitors with invisible reCAPTCHA v3: no puzzles, no login. The reCAPTCHA badge is hidden and the Help page's Privacy section shows Google's reCAPTCHA notice instead.

It is **off until a site key is set** (`REACT_APP_APPCHECK_SITE_KEY` in `pathgrid/.env`), and nothing is blocked until enforcement is switched on in the Firebase console. Set it up in this order:

1. **Create a reCAPTCHA v3 key** at <https://www.google.com/recaptcha/admin/create>: type *Score based (v3)*, domains `<project-id>.web.app`, `<project-id>.firebaseapp.com`, any custom domain, and `localhost`. Keep the *site key* and the *secret key*.
2. **Register the web app with App Check:** Firebase console → *Build → App Check → Apps* → the web app → *reCAPTCHA* → paste the **secret key** → *Save*.
3. **Add the site key:** put the **site key** in `pathgrid/.env` as `REACT_APP_APPCHECK_SITE_KEY=...`, then build and deploy hosting.
4. **Watch before enforcing:** *App Check → APIs → Cloud Firestore* shows verified vs. unverified requests. Wait until nearly all are verified (give older open tabs and installed copies a day or two to update).
5. **Enforce for Cloud Firestore only:** *App Check → APIs → Cloud Firestore → Enforce*. Leave *Authentication* unenforced: creating admin accounts uses a separate, temporary Firebase app.
6. **Local development after enforcing:** set `REACT_APP_APPCHECK_DEBUG_TOKEN=true` in `pathgrid/.env`, run `npm start`, copy the debug token printed in the browser console, and add it under *App Check → Apps → ⋮ → Manage debug tokens*. Debug tokens are ignored in production builds. The rules tests use the emulator, which App Check does not affect.

To undo: *Unenforce* in the console (takes effect within minutes). Removing the site key and redeploying only matters after that.

## Deploy

```bash
cd pathgrid && npm run build && cd ..
firebase deploy --only hosting           # the web app
firebase deploy --only firestore:rules   # when firestore.rules changed
```

## Documentation

- [PRD_Context.md](PRD_Context.md) — requirements, Firestore schema (`buildings`, `floors`, `floor_plans`, `campuses`), workflows
- [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) — architecture, including the smart-mapping and campus extensions
- [PROJECT_DOCUMENTATION.md](PROJECT_DOCUMENTATION.md) — project overview
- [ACCESSIBILITY.md](ACCESSIBILITY.md) — accessibility audit results, automatic checks and what to test by hand
