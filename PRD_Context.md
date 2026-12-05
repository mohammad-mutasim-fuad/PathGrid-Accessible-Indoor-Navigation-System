# Product Requirement Document (PRD) & System Context: PathGrid

**Project Name:** PathGrid – Accessible Indoor Navigation System  
**Application Type:** Progressive Web Application (PWA)  
**Target Environment:** Mobile-First Web Browsers (iOS Safari, Android Chrome, Desktop)  
**Tech Stack:** React.js (ES6+), Tailwind CSS v4, Firebase (Auth, Firestore, Cloud Storage), HTML5 Canvas, Service Workers  
**Core Goal:** Provide dynamic, multi-floor indoor routing with stair-free accessibility filtering and offline resilience without requiring user logins or native app downloads.

---

## 1. System Roles & Access Control Matrix (RBAC)

PathGrid uses a single-repository React Single Page Application (SPA) architecture with strict role segregation:

| Role | Access URL | Authentication | Capabilities & Limits |
| :--- | :--- | :--- | :--- |
| **Public / Normal User** | `/` or `/?building=X&start=Y` | **None Required (0-Login)** | Read-only access to map visualizers, floor dropdowns, route calculations, and wheelchair mode toggles. Cannot modify database records. |
| **Facility Administrator** | `/admin` | **Firebase Email/Password Auth** | Upload 2D blueprint floorplan images, interactively place nodes and edges on a canvas editor, edit location names, and toggle out-of-service elevators/corridors. |

---

## 2. Technical Stack & Dependency Rules

1. **Frontend UI Framework:** React.js (Functional components with Hooks: `useState`, `useEffect`, `useRef`, `useContext`).
2. **Styling & Design System:** Tailwind CSS v4 (Imported via `@import "tailwindcss";` in `src/index.css`). No heavy third-party UI libraries (e.g., Material UI/AntD) allowed.
3. **Canvas & Pan/Zoom:** `react-zoom-pan-pinch` wrapping an HTML5 `<canvas>` or custom SVG overlay layer for smooth mobile gesture support.
4. **Icons:** `lucide-react`.
5. **Backend Services (BaaS):** Firebase Web SDK v9+ (Modular imports).
   - **Firestore:** Cloud NoSQL database for graph topology.
   - **Firebase Auth:** Admin session control.
   - **Cloud Storage:** Image hosting for floorplan blueprints (WebP/PNG).
6. **Offline Infrastructure:** PWA Service Worker (Stale-While-Revalidate caching strategy) + IndexedDB for local topological graph persistence.

---

## 3. Database Schema Specification (Firestore)

To optimize Firebase free-tier read quotas, graph topologies are **packed into single JSON floor documents** rather than individual node documents.

### Collection: `buildings`
* **Document ID:** `{building_id}` (e.g., `ENG_MAIN`)
```json
{
  "building_id": "ENG_MAIN",
  "building_name": "Engineering Complex",
  "total_floors": 3,
  "default_floor": 1,
  "isMapUpdated": false,
  "last_updated_timestamp": "2026-08-01T10:30:00Z",
  "canvas_width": 2400,
  "canvas_height": 1600,
  "units_per_meter": 66.4,
  "transition_weights": { "elevator": 10, "stairs": 15 }
}

```

* `canvas_width/height` grow automatically to fit an uploaded floor plan; map units are plan pixels.
* `units_per_meter` is set by the editor's **Measure → Set building scale** tool; edge weights are metres.
* `transition_weights` are the per-floor costs of elevators and stairs (metres of walking), editable in **Settings**.

### Collection: `floors`

* **Document ID:** `{building_id}_FL{floor_number}` (e.g., `ENG_MAIN_FL01`)

```json
{
  "building_id": "ENG_MAIN",
  "floor_number": 1,
  "floor_plan_image_url": "firestore:floor_plans/ENG_MAIN_FL01#1765000000000",
  "graph_topology": {
    "nodes": [
      { "id": "N101", "name": "Main Entrance", "x": 120, "y": 450, "type": "entrance", "is_accessible": true },
      { "id": "N102", "name": "Lab 101", "x": 200, "y": 450, "type": "room", "is_accessible": true },
      { "id": "N103", "name": "Staircase A", "x": 350, "y": 200, "type": "stairs", "is_accessible": false },
      { "id": "N104", "name": "Elevator 1", "x": 370, "y": 220, "type": "elevator", "is_accessible": true, "out_of_service": false }
    ],
    "edges": [
      { "source": "N101", "target": "N102", "weight": 15, "type": "corridor", "is_accessible": true },
      { "source": "N102", "target": "N103", "weight": 20, "type": "stairs", "is_accessible": false },
      { "source": "N102", "target": "N104", "weight": 22, "type": "corridor", "is_accessible": true }
    ]
  }
}

```

* `floor_plan_image_url` holds either a plain image URL or a versioned pointer to a `floor_plans` document (replacing a plan changes the pointer, so every open map reloads it).
* Optional place fields on room / restroom / entrance nodes: `room_number`, `category` (see `src/services/roomCategories.js`), `department`, `keywords` (string array, searchable) and `hidden` (routable but not offered to visitors).
* Stairs/elevators on different floors are linked by sharing a `transition_id`.

### Collection: `floor_plans`

* **Document ID:** same as the floor document (e.g., `ENG_MAIN_FL01`).
* Uploaded floor plans are compressed in the browser (WebP, JPEG fallback, longest side ≤ 2400 px) and stored as base64 so the project works on the free Firebase plan without Cloud Storage. Public read; admin writes are validated (type, size ≤ 950,000 chars, dimensions, identity).

```json
{ "building_id": "ENG_MAIN", "floor_number": 1, "mime_type": "image/webp", "data": "<base64>", "width": 2400, "height": 1600, "updated_at": "2026-12-05T10:00:00.000Z" }
```

### Collection: `campuses`

* **Document ID:** `{campus_id}` (capital letters, digits, underscores, e.g., `MAIN_CAMPUS`). A building belongs to at most one campus.

```json
{
  "campus_id": "MAIN_CAMPUS",
  "campus_name": "Main Campus",
  "building_ids": ["ENG_MAIN", "LIB"],
  "connections": [
    { "id": "C1", "from": { "building_id": "ENG_MAIN", "node_id": "N100" }, "to": { "building_id": "LIB", "node_id": "LIB_E1" },
      "distance_m": 120, "is_accessible": true, "description": "Covered walkway", "out_of_service": false }
  ],
  "isMapUpdated": true,
  "last_updated_timestamp": "2026-12-05T10:00:00.000Z"
}
```

---

## 4. Core Algorithms & Logic Specifications

### 4.1 Client-Side A* Pathfinding Engine (`src/services/aStarEngine.js`)

* **Execution Location:** Runs purely on the user's client browser CPU (0ms network request latency).
* **Inputs:** `(graphData, startNodeId, targetNodeId, isWheelchairModeActive)`
* **Accessibility Filtering Logic:**
* If `isWheelchairModeActive === true`: The engine must pre-filter the graph's `nodes` and `edges` arrays before running the A* heuristic evaluation.
* Any node or edge where `type === 'stairs'` or `is_accessible === false` is pruned from the working adjacency matrix.
* Any elevator marked with `out_of_service === true` must be treated as an impassable obstacle (edge weight = $\infty$).


* **Output:** An ordered array of node objects representing the continuous spatial path, total calculated distance, and step-by-step turn directions.

### 4.2 Multi-Floor Transition Logic

* Elevator and Stair nodes that span multiple levels share matching transition IDs (e.g., `Elevator_A` exists on Floor 1, Floor 2, Floor 3).
* The routing engine computes the entire 3D continuous path in memory across all floor sub-graphs.
* The UI slices the calculated path array per floor level, drawing the active segment for the current floor and displaying a "Switch to Floor X" interactive prompt when a transition node (Elevator) is reached.

---

## 5. Key Functional Workflows & Features

### 5.1 QR Code Location Auto-Initialization

* Wall-mounted QR codes point directly to the app URL with pre-filled starting query parameters:
`https://pathgrid.app/?building=ENG_MAIN&floor=1&start=N101` (`startNode` is also accepted).
* Upon mounting, the React app parses the window URL parameters and auto-populates the "Starting Point" dropdown state without manual user searching. Elevators and stairs can be QR start points too.
* **Destination links** use `to` (or `destination`): `?building=LIB&to=LIB_R1`. With a start, the route is shown straight away. The admin **QR Codes** page generates both "You are here" (`start`) and "Directions to" (`to`) codes; visitors can **Share directions** to any destination.

### 5.2 Real-Time Admin Flag Listener

* When a public user is navigating, an active Firestore `onSnapshot` listener monitors the `isMapUpdated` flag.
* If an admin flags an elevator as "Out of Service" at `/admin`, the client receives the push flag. If the user's active computed path relies on that broken elevator, the app automatically triggers a recalculation and displays an alert toast: *"Route updated due to facility change."*

### 5.3 Offline PWA Caching Strategy

* **Static Web Assets (JS/CSS/HTML):** Service Worker serves via **Cache-First** strategy.
* **Map Blueprints & Topologies:** Stored in browser **IndexedDB** on initial load.
* Mid-route network drops will **NOT** disrupt active navigation, as pathfinding math executes entirely on local client memory.

### 5.4 Floor Plans & Scale (admin, Map Editor)

* Upload a PNG/JPEG/WebP plan per floor (compressed in the browser, stored in `floor_plans`); show/hide and opacity while tracing.
* **Measure** two points of known length and **Set building scale**: every auto-measured distance on every floor is re-weighted in one transaction; distances typed in by hand are kept (also when nodes move).

### 5.5 Automatic Floor Plan Scanning

* **Scan floor plan** runs in a Web Worker (`src/services/planScanner.js`): walls by Otsu threshold, text removed, door gaps closed to split open space into rooms and corridors (length/width ratio), corridor centre lines by Zhang-Suen thinning, doorways where regions meet, entrances where the building meets the outside.
* The result (walkways, rooms with doorways linked to the walkway, entrances) is **previewed** and added on **Accept scan** as one undo step (`src/services/scanDraft.js`). Already-mapped rooms are skipped.

### 5.6 Labelling

* The **Label places** queue walks through places with automatic names ("Room 3") in reading order: type a name, press Enter, move on; quick buttons fix the type or set a category. Staff-only categories hide the place from visitors.

### 5.7 Floor Links & Costs

* **Suggested floor links** pair stairs/elevators that sit on top of each other on different floors (shaft merges are validated); floor-change costs are editable per building.

### 5.8 Campus (multi-building) Routing

* Admins create a **campus**, choose its buildings and list **connections** (walking distance, step-free, description, closed).
* Optional **site map** (`/admin/campus/site`): upload a site plan (`site_plans/{campus_id}`), set its scale, scan or draw outdoor paths, and place **building doors** linked to each building's entrance (stored on the campus as `site_topology`, `site_plan_image_url`, `site_canvas_width/height`, `site_units_per_meter`). Routes then follow the outdoor paths and visitors see them in an **Outdoors** view ("Leave Engineering Complex at Main Entrance … Enter Library at East Door").
* Visitors get one route planner for all campus buildings. The routing graph namespaces node ids as `<building_id>::<node_id>`; the A* heuristic is zero across buildings (unrelated coordinates) so routes stay shortest. Directions include "Leave Engineering Complex at Main Entrance and walk 120 m to Library, East Door".

### 5.9 Visitor Search & Shortcuts

* **Find a place** searches names, room numbers, categories, departments, keywords and buildings. **Nearest restroom / Nearest exit** pick the closest by walking route (respecting Wheelchair Mode).

---

## 6. Directory Architecture & File Responsibilities

```text
pathgrid/
├── public/
│   ├── favicon.ico
│   ├── manifest.json         # PWA Manifest configuration
│   └── service-worker.js     # Service worker caching engine
├── src/
│   ├── assets/               # Static icons & placeholder floorplans
│   ├── components/
│   │   ├── MapCanvas.jsx     # HTML5 Canvas / react-zoom-pan-pinch route renderer
│   │   ├── RoomSelector.jsx  # Search, start/destination dropdowns, wheelchair toggle
│   │   ├── PlaceSearch.jsx   # "Find a place" combobox
│   │   ├── FloorPicker.jsx   # Level switching control bar
│   │   ├── BuildingPicker.jsx # Building switcher on campus maps
│   │   └── Admin/
│   │       ├── Login.jsx     # Protected admin authentication UI
│   │       ├── Editor.jsx    # Interactive node/edge plotting tool
│   │       ├── FloorPlanPanel.jsx / ScaleCalibrationPanel.jsx / ScanPanel.jsx
│   │       ├── LabelQueuePanel.jsx / VerticalSuggestionsPanel.jsx
│   │       ├── Campus.jsx    # Campus buildings + connections
│   │       └── QrCodes.jsx   # "You are here" / "Directions to" QR codes
│   ├── data/
│   │   └── mockMapData.json  # Fallback offline map graph
│   ├── services/
│   │   ├── firebase.js       # Firebase initialization & SDK exports
│   │   ├── aStarEngine.js    # Pure JS A* algorithm & accessibility graph pruning
│   │   ├── dbService.js      # Firestore fetchers & IndexedDB caching logic
│   │   ├── floorPlanService.js # Plan compression + firestore:floor_plans pointers
│   │   ├── planScanner.js    # Floor plan image -> walkways, rooms, doors, entrances
│   │   ├── scanDraft.js      # Scan result -> editor nodes/edges
│   │   ├── roomCategories.js # Categories & labelling rules
│   │   ├── verticalLinks.js  # Stair/elevator link suggestions
│   │   ├── campusService.js / campusGraph.js # Campus model & campus routing graph
│   │   └── placeSearch.js    # Visitor search ranking
│   ├── workers/
│   │   └── planScanner.worker.js # Runs the scanner off the main thread
│   ├── App.jsx               # Master React Router layout & state orchestration
│   ├── index.css             # Tailwind CSS v4 entry (@import "tailwindcss";)
│   └── index.js              # React DOM entry point
├── CLAUDE.md                 # AI prompt guidelines
└── PRD_Context.md            # Master system specifications (This File)

```

---

## 7. Development Safety Constraints

1. **Do Not Overwrite Main:** All team additions must occur in dedicated feature branches (`feature/ui-and-components`, `feature/sqa-and-tests`) and undergo PR approval.
2. **Deterministic Output:** Never rely on server API calls for path calculation; all graph mathematics must be contained inside `src/services/aStarEngine.js`.
3. **No External Maps API:** Do not import Google Maps or Mapbox APIs. The system relies entirely on custom 2D facility floorplans rendered on canvas overlays.

```

```