# Dr Driving Restyled

A redesigned 3D web version of the classic *Dr. Driving* game, inspired by and forked from the PC port originally created by [krishnassh](https://github.com/krishnassh).

<table>
  <tr>
    <td width="50%"><img src="public/assets/aistudio/intro_a06abd57.png" alt="Intro Screen" width="480" height="270" /></td>
    <td width="50%"><img src="public/Screenshot_2026-12-27_18-35-54.png" alt="Gameplay 1" width="480" height="270" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/Screenshot_2026-12-28_01-48-02.png" alt="Gameplay 2" width="480" height="270" /></td>
    <td width="50%"><img src="public/Screenshot_2026-12-28_01-51-58.png" alt="Gameplay 3" width="480" height="270" /></td>
  </tr>
</table>


## Key Modifications & Features

1. **Rebuilt in TypeScript & Three.js:** Replaced the original Rust + Macroquad/WASM architecture with a modern Vite, TypeScript, and Three.js web stack for zero-install browser play.
2. **4 Dynamic Time-of-Day Scenes:** Drive across four distinct lighting and atmospheric presets — **Morning**, **Noon**, **Evening**, and **Night**.
3. **6 Custom 3D Cars:** Choose from six different 3D vehicles with custom paint/color options.
4. **Open-World Mode:** Explore freely in an open-world driving environment alongside classic driving challenges.
5. **Physics-Based Car Rigging:** Features realistic suspension and wheel rigging physics for responsive vehicle handling.
6. **Smoke Effects:** Added smoke and exhaust gas effects to the cars. **(Accessible via settings)**

## Tech Stack

- **3D Rendering:** Three.js
- **Language:** TypeScript
- **Bundler / Dev Server:** Vite

## Keyboard Controls

### Driving & Transmission

| Key | Action |
| :--- | :--- |
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake / Reverse |
| `A` / `←` | Steer Left |
| `D` / `→` | Steer Right |
| `1` – `4` | Select Gear (`1`, `2`, `3`, `4`) |
| `Space` | Horn |

### Camera, Mirrors & Lights

| Key | Action |
| :--- | :--- |
| `C` | Cycle Camera View (`2` → `3` → `4` Cockpit) |
| `B` | Toggle Rear-View Mirror |
| `Z` | Toggle Left Mirror |
| `X` | Toggle Right Mirror |
| `Q` | Left Turn Indicator |
| `E` | Right Turn Indicator |
| `H` | Hazard Lights *(during driving)* / Toggle Help *(in menus)* |
| `L` | Cycle Lighting Preset (`Sunset` → `Morning` → `Noon` → `Night`) |

### Garage, Menus & Pause

| Key | Action |
| :--- | :--- |
| `Tab` / `Shift + Tab` | Switch Menu Tabs |
| `W` / `S` or `↑` / `↓` | Select Mission |
| `A` / `D` or `←` / `→` | Browse Cars / Navigate Options |
| `R` | Repair Car |
| `Enter` / `Space` | Confirm / Start Race |
| `P` / `Escape` | Pause, Resume, or Go Back (`Q` quits from Pause) |
| `Y` / `N` | Confirm or Cancel Dialogs |

## Run Locally

Make sure you have [Node.js](https://nodejs.org) installed on your system.

1. **Clone the repository:**
   ```bash
   git clone https://github.com
   cd Dr-Driving-Restyled
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Start the development server:**
   ```bash
   npm run dev
   ```

4. **Build for production:**
   ```bash
   npm run build
   ```

## Credits & Acknowledgments

- **Original PC Port:** [krishnassh/DrDriving-PC](https://github.com) — created by [krishnassh](https://github.com/krishnassh).
- **Original Game:** *Dr. Driving* by SUD Inc.
