# ProductVision POS

An offline desktop app for visual product recognition and local catalog management. A shopkeeper trains each product with a few camera angles or photos, then points a webcam at the item to see its name, price, SKU, description, and match confidence in real time. Recognition runs entirely on the local computer: no internet connection, cloud service, or telemetry is used.

Built with Electron, React, Vite, Tailwind CSS, TensorFlow.js (MobileNet V2), ZXing, and SQLite.

## Requirements

- Windows 10 or 11 (64-bit)
- A webcam for live scanning and in-app angle capture
- Node.js 20 or newer and npm (developed and tested with Node 24.21 and npm 11.19)
- About 500 MB of free disk space for dependencies, build output, and the app

## Install And Run

```powershell
npm install
npm run dev
```

`npm run dev` starts Vite on `http://127.0.0.1:5173` and launches Electron against it. The first start loads the bundled MobileNet model and can take a few seconds.

To run the production renderer without packaging:

```powershell
npm run build:renderer
npm start
```

## Build The Windows Installer

```powershell
npm run build
```

The NSIS installer is written to:

```text
release\ProductVision-POS-Setup-1.0.0.exe
```

The installer lets the user choose an install directory and creates Desktop and Start Menu shortcuts. It is not code-signed, so Windows SmartScreen may show an "Unknown publisher" warning; choose "More info" then "Run anyway" for a build you trust.

`npm run pack` creates an unpacked application folder under `release\win-unpacked` without building an installer.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start Vite and Electron together for development |
| `npm run dev:vite` | Start only the Vite development server |
| `npm run dev:electron` | Wait for Vite, then launch Electron |
| `npm run build:renderer` | Build the React renderer into `dist/` |
| `npm run build` | Build the renderer and the Windows NSIS installer |
| `npm run pack` | Build the renderer and an unpacked Windows app folder |
| `npm start` | Launch Electron using the existing `dist/` build |
| `npm run rebuild` | Optionally rebuild `better-sqlite3` for Electron |

## Using The App

### Live Scanner

1. Open **Live Scanner**. The app requests camera access and starts the first available camera.
2. Choose a camera from the device dropdown and use **Pause** / **Resume** or the **Match threshold** slider (`60%` to `95%`) as needed.
3. Hold a trained product in the frame. A match must stay on top for two consecutive frames before the result card locks on. After three missed frames the card returns to the searching state.
4. If the product is matched from an angle it has not seen, select **Add this view as a new angle**. The current camera frame is saved to that product to improve future recognition.
5. **Barcode assist** decodes EAN-13, EAN-8, UPC-A, UPC-E, Code 128, and QR codes locally. A scanned code is matched against the product SKU field.

### Catalog Management

Open **Manage Products** to search by name, SKU, or description and to add, edit, or delete products.

- The product form validates the name and price and supports optional SKU and description fields.
- Each product can hold up to 12 reference angles. Add photos by file picker, drag and drop, or the built-in webcam capture panel.
- JPG, PNG, and WebP files are supported up to 25 MB per file. Uploaded images are resized to a 1280 px maximum edge and stored as JPEG.
- MobileNet embeddings are generated locally for each new photo before the product is saved.
- Closing a form with unsaved edits shows an inline discard confirmation.
- Deleting a product asks for confirmation and removes its database rows and image files.

### Backup And Restore

**Export backup** writes a single JSON file containing product details and each angle's image data and embedding vector. **Import backup** merges products into the current catalog: products whose SKU already exists and unreadable entries are skipped, while everything already in the catalog is kept. Products without a SKU are added if their name, price, and data are valid.

## Data Storage

Everything is stored locally under Electron's application data directory. On Windows this is typically:

```text
%APPDATA%\ProductVision POS\
├── products.db
├── products.db-wal
├── products.db-shm
└── product-images\
```

- SQLite uses WAL mode, foreign keys, and cascading deletes.
- The database stores product fields and embeddings; `product-images` stores the image files referenced by relative filename.
- Backup files are ordinary JSON and may contain product photos, so treat them like catalog data.
- Uninstalling the app does not delete catalog data.
- To run against an isolated catalog, set `PRODUCTVISION_USER_DATA_DIR` to a folder path before launching. This is useful for testing or keeping separate catalogs.

To reset the app to an empty catalog, close it and move or delete the `ProductVision POS` data folder. Back up first if the catalog matters.

## Offline Model And Dependencies

- The MobileNet V2 alpha 1.0 feature-vector model is bundled under `public/models/mobilenet_v2_1.0_224/` and copied into `dist/models/` at build time. See `public/models/MODEL-NOTICE.txt` for model licensing information.
- The model loads through the bundled TensorFlow.js package using the local `app://bundle/` protocol. No model or library is fetched from the network at runtime.
- The feature extractor outputs 1280-dimensional vectors. The schema stores embeddings as JSON text and the matcher handles vector lengths dynamically.
- Loader settings use `version: 2`, `alpha: 1.0`, `modelUrl`, and `inputRange: [0, 1]`; this range is required for this model.
- `better-sqlite3` 13.2.0 ships a prebuilt N-API binary for `win32-x64`. `package.json` intentionally omits a `postinstall` rebuild and sets `npmRebuild: false`, so the same binary works under Electron without compiling native code. `npm run rebuild` remains available but is normally unnecessary. If the prebuilt binary is unavailable on another platform, install your platform's build tools and rebuild.

## Architecture

```text
electron/
  main.js        Window lifecycle, custom app:// and media:// protocols,
                 camera permissions, IPC validation, export/import dialogs
  preload.js     contextBridge exposing window.api.*
  database.js    SQLite schema, validation, CRUD, file handling, backups
src/
  App.jsx        Shell, navigation, catalog state, model loading, toasts
  components/    LiveScanner, ProductManager, ProductFormModal, dialogs, images
  vision/        MobileNet loader, embedding extraction, cosine matching,
                 ZXing barcode decoding
  hooks/         Camera stream management and device switching
  lib/           Constants, formatting, image preparation helpers
  styles/        Tailwind theme, dialog rules, animations, reduced-motion styles
```

### Matching Pipeline

1. The renderer draws a webcam frame to a capture canvas and optionally decodes a barcode.
2. If no SKU match is found, MobileNet extracts a feature embedding and the matcher computes cosine similarity against every stored angle, keeping the highest-scoring product.
3. The match must exceed the configured threshold and remain the top product for two consecutive frames.
4. Missing matches for three consecutive frames clear the active product card.

### Security Notes

- `contextIsolation` and `sandbox` are enabled; Node integration is disabled in the renderer.
- The renderer talks to SQLite and file storage only through validated IPC handlers.
- Only the main window on the trusted app origin is granted camera permission.
- The production Content Security Policy disallows inline/eval scripts, frames, and objects; the renderer is served from a privileged custom scheme so local model files load under the same policy.
- `media://product-images/` serves only plain filenames inside the product image directory and blocks path traversal.
- External windows, webviews, and navigation away from the app origin are denied.

## Troubleshooting

- **Camera does not start:** Check Windows Settings > Privacy & security > Camera, close other apps using the webcam, then choose **Try again** or **Find cameras**. The device dropdown refreshes the camera list.
- **No match appears:** Add at least one clear, well-lit reference photo to the product, match the angle to a saved photo, or lower the threshold slightly. The app requires two steady frames before locking on.
- **Vision engine error:** Select **Retry model** on the scanner or catalog banner. The model must be loaded from the installed `dist/` or packaged app resources; make sure `npm run build:renderer` ran before `npm start`.
- **Database locked or startup error:** Close other copies of the app (only one instance runs) and retry. If WAL files remain, keep them alongside `products.db`.
- **Installer blocked by SmartScreen:** Expected for an unsigned local build; use "More info" then "Run anyway" only if you trust the build.
- **Missing prebuilt SQLite binary:** Reinstall dependencies. The binary normally lives at `node_modules/better-sqlite3/prebuilds/win32-x64.node`.

## License

MIT
