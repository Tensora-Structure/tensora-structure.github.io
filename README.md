<div align="center">

<h1>🏗️ Tensora Structure</h1>

<p><strong>Browser-based Structural Engineering CAD · Analysis · Design · Detailing · Estimation</strong></p>

<p>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white"/>
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black"/>
  <img alt="Vite" src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white"/>
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white"/>
  <img alt="Build" src="https://img.shields.io/badge/build-passing-22c55e?style=flat-square"/>
  <img alt="IS Codes" src="https://img.shields.io/badge/IS_Codes-IS%20456%20%7C%20IS%20800%20%7C%20IS%20875%20%7C%20IS%201893-orange?style=flat-square"/>
  <img alt="License" src="https://img.shields.io/badge/license-private-red?style=flat-square"/>
</p>

<p>
  Tensora Structure is a fully client-side structural engineering platform that takes a project from <strong>concept to code-compliant design</strong> — with no server, no installation, and no licensing fees. Model in 2D or 3D, run a rigorous Direct Stiffness Method (DSM) analysis, perform IS-code checks (IS 456 Amendments 1–6 & IS 800 Amendments 1–2) for steel and RC, design slabs and foundations, generate reinforcement details, and export a complete BOQ / BBS / Excel report — all inside the browser.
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
| **Element type** | Euler-Bernoulli space frame element — 6 DOF per node (3 translation + 3 rotation) |
| **Analysis modes** | Planar XY, Planar ZY, and full 3D |
| **Geometric nonlinearity** | P-Delta second-order effects (linearised geometric stiffness) |
| **Solver** | Pure TypeScript direct stiffness method — no external math library |
| **Singularity detection** | Automatic near-singular stiffness matrix detection with user warnings |
| **Outputs** | Member forces & moments, joint displacements & reactions, unity checks |

### 🏛️ IS-Code Design Checks (Steel & RC)

- **IS 800** (Steel) — LSD and WSD; axial, bending, shear, combined biaxial, lateral-torsional buckling, slenderness limits
- **IS 456** (RC Concrete) — LSD and WSD; beam flexure & shear, biaxial column interaction, stirrup design, partial safety factors (γf, γm)
- Unity ratio reporting for every member with pass / warn / fail colour coding

### 🟫 Slab Design — IS 456 Annex D

- Two-way and one-way slab design engine
- Moment coefficient tables (αx, αy) for all support conditions
- L/d deflection checks with modification factors
- Minimum steel, distribution steel, and cover checks

### 🔩 Foundation Design — IS 456 / IS 6403 / IS 2911

| Foundation Type | Standard | Checks |
|---|---|---|
| Isolated footing | IS 456 / IS 6403 | Bearing, bending, shear, punching, min. steel |
| Strip footing | IS 456 / IS 6403 | Bearing, bending, shear |
| Raft foundation | IS 456 | Soil pressure, punching, flexure |
| Pile cap | IS 2911 | Pile capacity, pile cap moment & shear |

Full schedule generated per support joint.

### 🌬️ Wind & Seismic Loading

| Load Type | Standard | Parameters |
|---|---|---|
| **Wind** | IS 875 Part 3 | Basic wind speed Vb, terrain categories, k₁–k₄ multipliers, shape factor Cf |
| **Seismic (ELF)** | IS 1893 Part 1 | Zones II–V, Ah, design base shear Vb, story-force distribution, response reduction factor R |

### 🖊️ CAD Interface

- Canvas-based modelling: add / move / delete joints and frame members
- Slab region modelling (two-way / one-way, all boundary conditions)
- **Structure Wizard** — instant model generation for Residential, Commercial, and Warehouse typologies
- **Replicate / Array tool** — linear and grid duplication
- Orthographic snap, grid system, and axis lock
- DXF export of the structural model

### 📐 Structural Detailing

- SVG and DXF reinforcement detail drawings per member
- BBS shape sketches with IS 2502 shape codes embedded in the report
- Schedule-linked bar counts, diameters, and cut lengths

### 📊 Project Takeoff & Reporting

- Unified **BOQ** per IS 1200 / CPWD DSR format
- **BBS** (Bar Bending Schedule) per IS 2502
- Multi-sheet **Excel XLSX** export via ExcelJS (concrete, steel, slabs, foundations, BOQ, BBS sheets with embedded sketches)
- 6-tab in-app design report (see [Report & Export](#-report--export-capabilities))

### 🔐 Google Authentication

- JWT-based one-click Google Sign-In
- Login events (name + email) appended to a Google Sheet via Apps Script webhook
- Graceful degradation when OAuth client ID is not configured

---

## 🇮🇳 Indian Standards Compliance

| Standard | Scope |
|---|---|
| **IS 456 : 2000** | Plain & Reinforced Concrete — Code of Practice |
| **IS 800 : 2007** | General Construction in Steel — Code of Practice (LSD & WSD) |
| **IS 875 Part 3 : 2015** | Design Loads — Wind Loads |
| **IS 1893 Part 1 : 2016** | Criteria for Earthquake Resistant Design (ELF method) |
| **IS 1200 : 1992** | Method of Measurement of Building & Civil Engineering Works (BOQ) |
| **IS 2502 : 1963** | Code of Practice for Bending and Fixing of Bars for RC Work (BBS) |
| **IS 6403 : 1981** | Code of Practice for Determination of Bearing Capacity of Shallow Foundations |
| **IS 2911 Part 1 : 2010** | Design and Construction of Pile Foundations |

---

## 🛠️ Tech Stack

| Layer | Technology | Version |
|---|---|---|
| UI Framework | React | 19 |
| Language | TypeScript | ~5.8 |
| Build Tool | Vite | 6 |
| Styling | Tailwind CSS | 4 |
| DSM Solver | Pure TypeScript | — |
| Excel Export | ExcelJS | 4 |
| DXF Export | dxf-writer | 1 |
| Icons | Lucide React | 0.546 |
| Auth | Google Identity Services (JWT) | — |
| Deployment | Static — Vercel / Netlify / GitHub Pages / Docker | — |

---

## 🚀 Getting Started

### Prerequisites

- **Node.js** 18 or later
- **npm** 9 or later (bundled with Node 18)

### Installation

```bash
# Clone the repository
git clone https://github.com/<your-org>/tensora-structure.git
cd tensora-structure

# Install dependencies
npm install
```

### Development Server

```bash
npm run dev
# → http://localhost:3000
```

Hot Module Replacement (HMR) is enabled — edits to any source file reload instantly.

### Production Build

```bash
npm run build      # Outputs optimised static files to dist/
npm run preview    # Locally verify the production bundle
```

### Type-Check / Lint

```bash
npm run lint       # tsc --noEmit (zero warnings expected)
```

### Environment Variables

Copy `.env.example` to `.env.local` and populate the two values:

```
VITE_GOOGLE_CLIENT_ID=<your-oauth-client-id>
VITE_SHEETS_WEBHOOK_URL=<your-apps-script-exec-url>
```

The app functions in full analysis/design mode without these values; only the Google Sign-In button and login-logging are affected.

---

## 🔐 Google Auth & Login Logging

Three one-time setup steps:

### 1 — OAuth Client ID

In [Google Cloud Console](https://console.cloud.google.com/apis/credentials):

1. Configure the OAuth consent screen (External; add your email as a test user).
2. Create credentials → **OAuth client ID → Web application**.
3. Add your deployment origin (e.g. `https://tensora-structure.github.io`) to **Authorized JavaScript origins**.
4. Copy the **Client ID** → `VITE_GOOGLE_CLIENT_ID`.

### 2 — Google Sheets Webhook

1. Create a Google Sheet.
2. Open **Extensions → Apps Script** and paste the contents of [`google-apps-script/append_login.gs`](google-apps-script/append_login.gs).
3. **Deploy → New deployment → Web app**: Execute as *Me*, access *Anyone*.
4. Copy the `/exec` URL → `VITE_SHEETS_WEBHOOK_URL`.

### 3 — Wire up Credentials

| Environment | Method |
|---|---|
| **Local dev** | `.env.local` (see above) |
| **GitHub Actions CI/CD** | Repo → Settings → Secrets and variables → Actions → add `VITE_GOOGLE_CLIENT_ID` and `VITE_SHEETS_WEBHOOK_URL` |
| **Vercel / Netlify** | Project → Environment Variables dashboard |

---

## ☁️ Deploy

Tensora Structure is a **fully static client-side application** — no server, no database, no backend required. Any static host works.

### Vercel (recommended — zero config)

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
3. The site is live at `https://<user>.github.io/<repo>/`.

Manual redeploy anytime: Actions → **Deploy** → **Run workflow**.

### Docker / Container Platforms (Render · Railway · Fly.io · Cloud Run · AWS)

The included [`Dockerfile`](Dockerfile) builds the app and serves it with **nginx on port 80**.

```bash
docker build -t tensora-structure .
docker run -p 80:80 tensora-structure
```

Point any container platform at the repo root — no extra configuration required.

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
│   ├── App.tsx                      # Root component — layout, state, routing between panels
│   ├── types.ts                     # Canonical TypeScript type definitions
│   ├── solver.ts                    # 2-D planar Direct Stiffness Method (DSM) solver
│   ├── solver3D.ts                  # Full 3-D space frame DSM solver (6 DOF/node, P-Delta, Alignment-Chart K)
│   ├── components/
│   │   ├── Canvas.tsx               # SVG/Canvas CAD interface (joints, members, slabs)
│   │   ├── PropertyPanel.tsx        # Context-sensitive properties & load input panel
│   │   ├── ResultsPanel.tsx         # Analysis results, member forces, unity checks
│   │   └── StructuralDetailing.tsx  # SVG/DXF reinforcement detail drawings & BBS
│   └── lib/
│       ├── designEngine.ts          # IS 456 / IS 800 code-check engine (beams, columns, slabs)
│       ├── foundationEngine.ts      # IS 456 / IS 6403 / IS 2911 foundation design
│       ├── projectReportEngine.ts   # BOQ, BBS, Excel XLSX multi-sheet export engine
│       └── googleAuth.ts            # Google Identity Services JWT auth wrapper
├── google-apps-script/
│   └── append_login.gs              # Apps Script webhook — appends logins to Google Sheet
├── Dockerfile                       # nginx-based production container image
├── vercel.json                      # Vercel SPA rewrite rules
├── vite.config.ts                   # Vite + Tailwind + React plugin configuration
└── tsconfig.json                    # Strict TypeScript configuration
```

```
┌─────────────────────────────────────────────────────────────┐
│                         Browser                             │
│                                                             │
│  ┌──────────┐   Model    ┌────────────┐   Results           │
│  │  Canvas  │ ─────────► │  Solver    │ ─────────►          │
│  │  (CAD)   │            │ (DSM 2D/3D)│          │          │
│  └──────────┘            └────────────┘          │          │
│                                                   ▼          │
│  ┌──────────┐            ┌────────────┐   ┌──────────────┐  │
│  │ Property │            │  Design    │   │   Results    │  │
│  │  Panel   │ ─────────► │  Engine   │   │   Panel      │  │
│  └──────────┘            │ (IS codes) │   │  (Reports)   │  │
│                          └────────────┘   └──────────────┘  │
│                                │                             │
│                       ┌────────┴────────┐                   │
│                       │  Export Engines  │                   │
│                       │  BOQ · BBS · DXF │                   │
│                       │  Excel XLSX      │                   │
│                       └─────────────────┘                   │
└─────────────────────────────────────────────────────────────┘
```

---

## 📋 Report & Export Capabilities

The in-app **Design Report** modal contains six tabs:

| Tab | Contents |
|---|---|
| **Summary & Sizes** | Member schedule: section, material, length, governing load combination |
| **Stress & Code Design** | Per-member IS 456 / IS 800 unity ratios, demand/capacity values, pass/fail status |
| **Slab & Footing** | IS 456 Annex D slab results; foundation schedule with bearing, punching, flexure checks |
| **BOQ** | Bill of Quantities per IS 1200 / CPWD DSR — concrete, formwork, steel, excavation |
| **BBS** | Bar Bending Schedule per IS 2502 — bar mark, shape code, diameter, count, cut length, weight |
| **Structural Detailing** | SVG reinforcement drawings with IS 2502 shape sketches for each member |

### Export Formats

| Format | Content | Library |
|---|---|---|
| **XLSX** | Multi-sheet workbook: Concrete Design, Steel Design, Slabs, Foundations, BOQ, BBS with embedded shape sketches | ExcelJS |
| **DXF** | Structural model geometry or member reinforcement detail | dxf-writer |
| **SVG** | Inline reinforcement detail drawings (screen / print) | Native SVG |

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

**Tensora Structure** — Structural Analysis · IS Code Design · Detailing · Estimation, all in the browser.

</div>
