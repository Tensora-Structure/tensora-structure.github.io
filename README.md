<div align="center">

<h1>🏗️ Tensora Structure</h1>

<p><strong>Browser-based Structural Engineering CAD · Analysis · Design · Foundation · BIM · Detailing · Estimation</strong></p>

<p>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white"/>
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black"/>
  <img alt="Vite" src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white"/>
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-0.188-000000?style=flat-square&logo=three.js&logoColor=white"/>
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white"/>
  <img alt="Build" src="https://img.shields.io/badge/build-passing-22c55e?style=flat-square"/>
  <img alt="IS Codes" src="https://img.shields.io/badge/IS_Codes-IS%20456%20%7C%20IS%20800%20%7C%20IS%201893%20%7C%20IS%202911-orange?style=flat-square"/>
  <img alt="License" src="https://img.shields.io/badge/license-private-red?style=flat-square"/>
</p>

<p>
  Tensora Structure is a fully client-side structural engineering platform that takes a project from <strong>concept to code-compliant design</strong>, with no server, no installation, and no licensing fees. Model in 2D or 3D, run a Direct Stiffness Method (DSM) analysis, perform IS-code checks (IS 456 Amendments 1-6, IS 800 Amendments 1-2, IS 13920, IS 16700, IS 2911, and more) with automated RCC and steel optimization, design shallow footings, Winkler rafts, piled-rafts, and pile groups in an interactive 3D Foundation Studio, coordinate up to LOD 500 buildings in BIM Studio, generate reinforcement details, and export complete BOQ / BBS / Excel / IFC / DXF deliverables right inside the browser.
</p>

---

<!-- Add a demo GIF or screenshot here -->
<!-- ![Tensora Structure Demo](docs/demo.gif) -->

</div>

---

## Table of Contents

1. [Feature Highlights](#-feature-highlights)
2. [Indian Standards Compliance](#-indian-standards-compliance)
3. [Tech Stack](#-tech-stack)
4. [Getting Started](#-getting-started)
5. [Google Auth & Login Logging](#-google-auth--login-logging)
6. [Deploy](#-deploy)
7. [Architecture Overview](#-architecture-overview)
8. [Report & Export Capabilities](#-report--export-capabilities)
9. [Contributing](#-contributing)

---

## ✨ Feature Highlights

### 🧮 Structural Direct Stiffness Solver (2D & 3D DSM)

| Capability | Details |
|---|---|
| **Element type** | Euler-Bernoulli space frame element, 6 DOF per node (3 translation + 3 rotation) |
| **Analysis modes** | Planar XY, Planar ZY, and full 3D |
| **Geometric nonlinearity** | P-Delta second-order effects (linearized geometric stiffness) and alignment-chart K factors |
| **Modal dynamics** | 3D/2D eigen-mode extraction with mass participation and torsional modes |
| **Solver** | Pure TypeScript direct stiffness method with no external math library |
| **Singularity detection** | Automatic near-singular stiffness matrix detection with user warnings |
| **Outputs** | Member forces and moments, joint displacements and reactions, modal results, unity checks |

### 🏛️ IS-Code Design Checks & Auto-Optimization (Steel & RC)

- **IS 800 (Steel):** LSD and WSD; axial, bending, shear, combined biaxial, lateral-torsional buckling, angle strut/tension `lambda_e`, and slenderness limits
- **IS 456 (RC Concrete):** LSD and WSD; beam flexure, shear, and torsion, biaxial column interaction (SP 16), stirrup design, shear walls (`SW_*`), and partial safety factors (γf, γm)
- **Optimize RCC & Optimize Steel:** Iterative multi-pass DSM re-analysis optimizers that resize sections and tune reinforcement ratios per Indian codal provisions (`IS 456`, `IS 13920`, `SP 16`, `SP 34`, `IS 16172`, `IS 10262`, `IS 16700`, `IS 800`, and `IS 2062` grades E250 to E450)
- **Lateral System Generator:** Shear wall and core wall support for tall, drift-governed frames
- Unity ratio reporting for every member with pass / warn / fail color coding

### 🟫 Slab Design (IS 456 Annex D)

- Two-way and one-way slab design engine
- Moment coefficient tables (αx, αy) for all support conditions
- L/d deflection checks with modification factors
- Minimum steel, distribution steel, corner torsion mesh (Annex D-1.8), and cover checks

### 🔩 Interactive Foundation & Pile Plan Studio (IS 456 / IS 6403 / IS 8009 / IS 2950 / IS 14458 / IS 2911)

A dedicated 7-tab **Foundation Studio** with live Three.js 3D visualization (rebar cages, starter dowels, M10 PCC blinding, deformed mats with cutouts, borehole strata, GWT plane, and under-reamed bulbs) and one-click **Sync BOQ** integration back to the master project report, detailing view, and BIM model:

| Studio Tab | Standard | Capabilities |
|---|---|---|
| **Isolated Pad** | IS 456 / IS 6403 | Auto-sizer, zero-tension biaxial bearing solver, clipped 2/3/4-sided punching, central band steel, Annex F crack width, sliding and overturning |
| **Combined & Strap** | IS 456 / SP 34 | Combined rectangular/trapezoidal footings and strap beam equilibrium design |
| **Sloped & Wall** | IS 456 / IS 14458 | 40-slice sloped/trapezoidal footings and cantilever retaining walls (Rankine/Coulomb, Mononobe-Okabe seismic, shear key) |
| **Raft / Mat** | IS 2950 Part 1 | 2D Winkler FEM plate raft solver with uplift detection and multi-combo load envelopes |
| **Piled-Raft** | IS 2950 / IS 2911 | Coupled hybrid FEM with nonlinear capped pile springs, L-shape and rectangular opening cutouts |
| **Pile Studio** | IS 2911 Part 1 & 4 | Layer-by-layer pile capacity, sounding selection, Gabriel-graph grouping, 1-20 pile cap patterns with coupled `I_xz` biaxial rigid-cap distribution, 2-phase cost optimizer, collision-safe numbering, driving QC, CSV and R12 DXF export |
| **Soil & Codes** | IS 6403 / IS 8009 | Bearing capacity, borehole strata, elastic and NC/OC consolidation settlement with 30-term Terzaghi time-rate curves |

### 🏢 BIM Studio (3D Simulation & LOD 100-500 Vertical BIM)

Positioned directly before Demo Models in the workspace bar, **BIM Studio** syncs bidirectionally with structural geometry, materials, foundations, and sections:

- **3D WebGL Viewport:** Interactive Three.js viewer covering structural, architectural, foundation (`IfcFooting`, `IfcPile`), and MEP categories (`IfcDuctSegment`, `IfcPipeSegment`, `IfcCableCarrierSegment`, `IfcAirTerminal`)
- **LOD 100-500 Progression:** Progressive vertical detailing including rebar tonnage, fabrication marks, and asset verification metadata
- **OpenBIM Interoperability:** IFC4 STEP and IFCX/SAM-JSON import/export round-trips, plus a pluggable Rust/WASM compute adapter boundary (`wasmBridge.ts`)
- **Coordination & QA:** Automated clash detection and clash matrix, BCF-JSON issue import/export, 15 built-in IDS 1.0 rules with XML export, and revision snapshots with cost/carbon diffs
- **Drawings, Presets & Scripting:** North-arrow floor plans, 7-sheet A3 print pack (`A-101` to `A-304`), 4 preset buildings (`office_g3`, `portal_warehouse`, `villa_g1`, `tower_pile_g5`), materials & assemblies library, JSON parametric BIM script runner, and OBJ mesh export

### 🌬️ Wind & Seismic Loading

| Load Type | Standard | Parameters |
|---|---|---|
| **Wind** | IS 875 Part 3 | Basic wind speed Vb, terrain categories, k1-k4 multipliers, shape factor Cf |
| **Seismic (ELF)** | IS 1893 Part 1 | Zones II-V, Ah, design base shear Vb, story-force distribution, response reduction factor R |

### 🖊️ CAD Interface

- Canvas-based modeling: add, move, and delete joints, frame members, and shear walls
- Slab region modeling (two-way / one-way, all boundary conditions)
- **Structure Wizard** and **Demo Models** (`Portal Frame`, `Multi-Story Frame`, `Bridge`) for quick setup
- **Replicate / Array tool** for linear and grid duplication
- Orthographic snap, grid system, and axis lock
- DXF export of the structural model

### 📐 Structural Detailing

- SVG and DXF reinforcement detail drawings per member
- IS 13920 ductile confining zones (`l_0`, `2d`), `L_d` development/anchorage bends, deep-beam side-face steel, shear wall double-curtain mesh, slab corner torsion mesh (Annex D-1.8), M10 PCC blinding, and starter dowels
- BBS shape sketches with IS 2502 shape codes embedded in the report
- Schedule-linked bar counts, diameters, and cut lengths (including live Foundation Studio overrides)

### 📊 Project Takeoff & Reporting

- Unified **BOQ** per IS 1200 / CPWD DSR format
- **BBS** (Bar Bending Schedule) per IS 2502 with bend deductions, wastage, and IS 1786 unit weights
- Multi-sheet **Excel XLSX** export via ExcelJS (concrete, steel, slabs, foundations, BOQ, and BBS sheets with embedded sketches)
- Standalone printable A4 HTML calculation sheets and RFC 4180 CSV BBS exports from Foundation Studio
- 6-tab in-app design report (see [Report & Export Capabilities](#-report--export-capabilities))

### 🔐 Google Authentication

- JWT-based one-click Google Sign-In
- Login events (name + email) appended to a Google Sheet via Apps Script webhook
- Graceful degradation when OAuth client ID is not configured

---

## 🇮🇳 Indian Standards Compliance

| Standard | Scope |
|---|---|
| **IS 456 : 2000** | Plain & Reinforced Concrete: Code of Practice (LSD & WSD) |
| **IS 800 : 2007** | General Construction in Steel: Code of Practice (LSD & WSD) |
| **IS 808 / IS 4923 / IS 2062** | Rolled Steel Sections, Hollow Sections, and Structural Steel Grades (E250-E450) |
| **IS 875 Part 3 : 2015** | Design Loads: Wind Loads |
| **IS 1893 Part 1 : 2016** | Criteria for Earthquake Resistant Design (ELF method) |
| **IS 13920 : 2016** | Ductile Design and Detailing of Reinforced Concrete Structures |
| **IS 16700 : 2017** | Criteria for Structural Safety of Tall Concrete Buildings |
| **IS 1200 : 1992** | Method of Measurement of Building & Civil Engineering Works (BOQ) |
| **IS 2502 : 1963** | Code of Practice for Bending and Fixing of Bars for RC Work (BBS) |
| **IS 10262 / IS 16172 / SP 16 / SP 34** | Mix Proportioning, Design Aids, and Reinforcement Detailing |
| **IS 6403 : 1981** | Bearing Capacity of Shallow Foundations |
| **IS 8009 Part 1 : 1976** | Calculation of Settlements of Shallow Foundations |
| **IS 2950 Part 1 : 1981** | Design and Construction of Raft Foundations |
| **IS 14458 Part 1** | Retaining Wall Design (Earth Pressure & Stability) |
| **IS 2911 Part 1 & Part 4** | Design, Construction, and Load Testing of Pile Foundations |

---

## 🛠️ Tech Stack

| Layer | Technology | Version |
|---|---|---|
| UI Framework | React | 19 |
| Language | TypeScript | ~5.8 |
| Build Tool | Vite | 6 |
| 3D Rendering | Three.js (WebGL) | 0.188 |
| Styling | Tailwind CSS | 4 |
| DSM, Foundation & BIM Engines | Pure TypeScript | Built-in |
| Excel Export | ExcelJS | 4.4 |
| DXF Export | dxf-writer | 1.18 |
| Icons | Lucide React | 0.546 |
| Auth | Google Identity Services (JWT) | OAuth 2.0 |
| Deployment | Static (GitHub Pages / Vercel / Netlify / Docker) | Zero backend |

---

## 🚀 Getting Started

### Prerequisites

- **Node.js** 18 or later
- **npm** 9 or later (bundled with Node 18)

### Installation

```bash
# Clone the repository
git clone https://github.com/Tensora-Structure/tensora-structure.github.io.git
cd tensora-structure.github.io

# Install dependencies
npm install
```

### Development Server

```bash
npm run dev
# Opens at http://localhost:3000
```

Hot Module Replacement (HMR) is enabled, so edits to any source file reload instantly.

### Production Build

```bash
npm run build      # Outputs optimized static files to dist/
npm run preview    # Locally verify the production bundle
```

### Type-Check / Lint

```bash
npm run lint       # tsc --noEmit (zero errors expected)
```

### Environment Variables

Copy `.env.example` to `.env.local` and populate the two values:

```
VITE_GOOGLE_CLIENT_ID=<your-oauth-client-id>
VITE_SHEETS_WEBHOOK_URL=<your-apps-script-exec-url>
```

The app runs in full analysis/design mode without these values; only Google Sign-In and login logging are affected.

---

## 🔐 Google Auth & Login Logging

Three one-time setup steps:

### 1. OAuth Client ID

In [Google Cloud Console](https://console.cloud.google.com/apis/credentials):

1. Configure the OAuth consent screen (External; add your email as a test user).
2. Create credentials: **OAuth client ID → Web application**.
3. Add your deployment origin (e.g. `https://tensora-structure.github.io`) to **Authorized JavaScript origins**.
4. Copy the **Client ID** to `VITE_GOOGLE_CLIENT_ID`.

### 2. Google Sheets Webhook

1. Create a Google Sheet.
2. Open **Extensions → Apps Script** and paste the contents of [`google-apps-script/append_login.gs`](google-apps-script/append_login.gs).
3. **Deploy → New deployment → Web app**: Execute as *Me*, access *Anyone*.
4. Copy the `/exec` URL to `VITE_SHEETS_WEBHOOK_URL`.

### 3. Wire up Credentials

| Environment | Method |
|---|---|
| **Local dev** | `.env.local` (see above) |
| **GitHub Actions CI/CD** | Repo → Settings → Secrets and variables → Actions → add `VITE_GOOGLE_CLIENT_ID` and `VITE_SHEETS_WEBHOOK_URL` |
| **Vercel / Netlify** | Project → Environment Variables dashboard |

---

## ☁️ Deploy

Tensora Structure is a **fully static client-side application** with no server, no database, and no backend required. Any static host works.

### Vercel (recommended, zero config)

```bash
npm i -g vercel
vercel
```

Or connect the GitHub repo in the Vercel dashboard. `vercel.json` handles SPA rewrites automatically.

### Netlify

| Setting | Value |
|---|---|
| Build command | `npm run build` |
| Publish directory | `dist` |

### GitHub Pages (CI/CD included)

A workflow at [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) builds and deploys on every push to `main`.

1. Push the repo to GitHub.
2. Settings → Pages → Source: **GitHub Actions**.
3. The site goes live at `https://tensora-structure.github.io/` (or your own GitHub Pages URL).

Manual redeploy anytime: Actions → **Deploy** → **Run workflow**.

### Docker / Container Platforms (Render · Railway · Fly.io · Cloud Run · AWS)

The included [`Dockerfile`](Dockerfile) builds the app and serves it with **nginx on port 80**.

```bash
docker build -t tensora-structure .
docker run -p 80:80 tensora-structure
```

Point any container platform at the repo root with no extra configuration required.

### Any Static File Server

```bash
npm run build
cp -r dist /var/www/html/tensora
```

---

## 🗂️ Architecture Overview

```
tensora-structure/
├── src/
│   ├── App.tsx                       # Root component: layout, state, view routing, report modal
│   ├── types.ts                      # Canonical TypeScript type definitions
│   ├── solver.ts                     # 2D planar Direct Stiffness Method (DSM) solver
│   ├── solver3D.ts                   # Full 3D space frame DSM solver (6 DOF/node, P-Delta, modal)
│   ├── bim/
│   │   ├── types.ts                  # BIM model, element, clash, BCF, IDS, revision types
│   │   ├── materialsAndTypes.ts      # BIM materials, assemblies, and preset buildings
│   │   ├── modelBuilder.ts           # Bidirectional sync from structural/foundation models
│   │   ├── parametricBuilder.ts      # Parametric JSON BIM script runner (incl. MEP elements)
│   │   ├── ifcEngine.ts              # IFC4 STEP / IFCX round-trip, BCF-JSON, IDS 1.0 XML
│   │   ├── clashAndValidator.ts      # Clash detection, matrix rules, IDS validation, diffing
│   │   ├── drawingGenerator.ts       # 2D floor plans (North arrow) & 7-sheet A3 print pack
│   │   ├── exporters3d.ts            # Three.js OBJ mesh exporter
│   │   └── wasmBridge.ts             # Pluggable Rust/WASM & external viewer adapter boundary
│   ├── components/
│   │   ├── Canvas.tsx                # SVG/Canvas CAD interface (joints, members, slabs)
│   │   ├── Toolbar.tsx               # Top modeling & action toolbar
│   │   ├── PropertyPanel.tsx         # Context-sensitive properties, loads, Foundation Studio link
│   │   ├── ResultsPanel.tsx          # Analysis results, displacements, forces, modal & unity checks
│   │   ├── StructuralDetailing.tsx   # SVG/DXF reinforcement drawings, IS 13920 zones & BBS
│   │   ├── BbsShapeSketch.tsx        # IS 2502 bar-bending shape sketch renderer
│   │   ├── BimWorkspace.tsx          # Full-scale BIM Studio workspace & coordination panels
│   │   ├── BimViewport3D.tsx         # Three.js WebGL 3D BIM viewport
│   │   ├── FoundationWorkspace.tsx   # 7-tab Interactive Foundation Studio & BOQ sync
│   │   ├── FoundationViewport3D.tsx  # Three.js WebGL 3D footing, raft, pile & strata viewer
│   │   ├── FoundationShallowViews.tsx  # Isolated, Combined/Strap, Raft & Soil/Codes UI
│   │   ├── FoundationAdvancedViews.tsx # Piled-Raft, Sloped Footing, IS 14458 Wall & Consolidation UI
│   │   ├── PilePlanStudioView.tsx    # IS 2911 Pile Plan Studio UI & driving QC
│   │   └── LoginScreen.tsx           # Google Sign-In UI
│   ├── lib/
│   │   ├── designEngine.ts           # IS 456 / IS 800 code-check engine (beams, columns, slabs)
│   │   ├── rccOptimizer.ts           # Multi-pass Indian-code RCC section & rebar optimizer
│   │   ├── steelOptimizer.ts         # Multi-pass IS 800 / IS 2062 steel section optimizer
│   │   ├── steelSections.ts          # Rolled, hollow, and welded steel section library
│   │   ├── lateralSystemGenerator.ts # Shear wall and core wall lateral-system helper
│   │   ├── foundationEngine.ts       # Core shallow/raft/pile schedule engine
│   │   ├── foundationStudioEngine.ts # IS 6403, IS 8009, biaxial footing & Winkler raft FEM
│   │   ├── foundationAdvancedEngine.ts # Piled-raft FEM, cutouts, envelopes, sloped & IS 14458 wall
│   │   ├── pilePlanEngine.ts         # IS 2911 capacity, Gabriel grouping, coupled I_xz caps & DXF
│   │   ├── foundationReportExporter.ts # Standalone A4 HTML calculation sheet & BBS CSV exporter
│   │   ├── projectReportEngine.ts    # BOQ, IS 2502 BBS, wastage & Excel XLSX export engine
│   │   └── googleAuth.ts             # Google Identity Services JWT auth wrapper
│   └── utils/
│       └── shapeToPng.ts             # Offscreen sketch PNG encoder for XLSX embeds
├── google-apps-script/
│   └── append_login.gs               # Apps Script webhook: appends logins to Google Sheet
├── Dockerfile                        # nginx-based production container image
├── vercel.json                       # Vercel SPA rewrite rules
├── vite.config.ts                    # Vite + Tailwind + React plugin configuration
└── tsconfig.json                     # Strict TypeScript configuration
```

```
┌────────────────────────────────────────────────────────────────────┐
│                             Browser                                │
│                                                                    │
│  ┌──────────┐    Model     ┌────────────┐    Results               │
│  │  Canvas  │ ───────────► │   Solver   │ ───────────►             │
│  │  (CAD)   │              │ (DSM 2D/3D)│              │           │
│  └──────────┘              └────────────┘              ▼           │
│  ┌──────────┐              ┌────────────┐      ┌──────────────┐    │
│  │ Property │              │   Design   │      │   Results    │    │
│  │  Panel   │ ───────────► │  & Auto-   │      │    Panel     │    │
│  └──────────┘              │ Optimizers │      │  (Reports)   │    │
│                            └─────┬──────┘      └──────────────┘    │
│                     ┌────────────┴────────────┐                    │
│                     ▼                         ▼                    │
│          ┌────────────────────┐    ┌────────────────────┐          │
│          │ Foundation Studio  │◄──►│     BIM Studio     │          │
│          │ (IS 456/2950/2911) │    │  (3D / LOD 100-500 │          │
│          │  + Three.js WebGL  │    │    + IFC4 / IDS)   │          │
│          └──────────┬─────────┘    └──────────┬─────────┘          │
│                     └────────────┬────────────┘                    │
│                                  ▼                                 │
│                    ┌───────────────────────────┐                   │
│                    │      Export Engines       │                   │
│                    │ BOQ · BBS · XLSX · DXF    │                   │
│                    │ HTML PDF · IFC4 · BCF ·   │                   │
│                    │ IDS XML · A3 Pack · OBJ   │                   │
│                    └───────────────────────────┘                   │
└────────────────────────────────────────────────────────────────────┘
```

---

## 📋 Report & Export Capabilities

The in-app **Design Report** modal contains six tabs:

| Tab | Contents |
|---|---|
| **Summary & Sizes** | Member schedule: section, material, length, governing load combination |
| **Stress & Code Design** | Per-member IS 456 / IS 800 unity ratios, demand/capacity values, pass/fail status |
| **Slab & Footing** | IS 456 Annex D slab results; foundation schedule with bearing, punching, and flexure checks |
| **BOQ** | Bill of Quantities per IS 1200 / CPWD DSR: concrete, PCC blinding, formwork, steel, excavation |
| **BBS** | Bar Bending Schedule per IS 2502: bar mark, shape code, diameter, count, cut length, weight |
| **Structural Detailing** | SVG reinforcement drawings with IS 2502 shape sketches and IS 13920 zones for each member |

### Export Formats

| Format | Content | Library |
|---|---|---|
| **XLSX** | Multi-sheet workbook: Concrete Design, Steel Design, Slabs, Foundations, BOQ, and BBS with embedded shape sketches | ExcelJS |
| **HTML (Print-PDF)** | Standalone A4 calculation sheets from Foundation Studio | Built-in |
| **CSV** | IS 2502 foundation BBS (RFC 4180) and IS 2911 pile layout reports | Built-in |
| **DXF (R12)** | Structural model geometry, member reinforcement details, and pile cap plans | dxf-writer / Built-in |
| **SVG / A3 Sheet Pack** | Inline reinforcement detail drawings, floor plans with North arrow, and 7-sheet A3 print pack | Native SVG / HTML |
| **IFC4 STEP / IFCX** | OpenBIM model exchange with structural, architectural, foundation, and MEP elements | Built-in |
| **BCF-JSON / IDS 1.0 XML** | Coordination issue topics and buildingSMART validation rule sets | Built-in |
| **OBJ** | 3D mesh export of the BIM scene | Three.js `OBJExporter` |

---

## 🤝 Contributing

Contributions, issues, and feature requests are welcome.

1. **Fork** the repository.
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make your changes and ensure `npm run lint` exits cleanly.
4. Run `npm run build` and confirm it completes without errors.
5. Open a **Pull Request** with a clear description of changes.

Please follow the existing TypeScript conventions and include comments for any IS-code formula derivations so reviewers can verify correctness against the standard.

---

<div align="center">

Made with ♥ for the Indian structural engineering community.

**Tensora Structure**: Structural Analysis · IS Code Design · Foundation & Pile Studio · BIM Studio · Detailing · Estimation, all in the browser.

</div>
