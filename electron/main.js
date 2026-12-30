'use strict';

const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  protocol,
  session,
} = require('electron');
const database = require('./database');

const { AppError } = database;

const APP_NAME = 'ProductVision POS';
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || '';
const IS_DEV = DEV_SERVER_URL.length > 0;
const DEV_ORIGIN = IS_DEV ? new URL(DEV_SERVER_URL).origin : '';
const APP_URL = 'app://bundle/index.html';
const MAX_BACKUP_FILE_BYTES = 250 * 1024 * 1024;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

app.setName(APP_NAME);

const userDataOverride = process.env.PRODUCTVISION_USER_DATA_DIR;
if (userDataOverride) {
  app.setPath('userData', path.resolve(userDataOverride));
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow = null;
let imagesDirectory = '';

function isAllowedPageUrl(url) {
  if (typeof url !== 'string') {
    return false;
  }
  if (IS_DEV) {
    try {
      return new URL(url).origin === DEV_ORIGIN;
    } catch {
      return false;
    }
  }
  return url === 'app://bundle' || url.startsWith('app://bundle/');
}

function isTrustedPermissionOrigin(origin) {
  if (typeof origin !== 'string' || !origin || origin === 'null') {
    return false;
  }
  if (IS_DEV) {
    return origin === DEV_ORIGIN;
  }
  return origin === 'app://bundle';
}

function contentTypeFor(filePath) {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function textResponse(status, message) {
  return new Response(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

function registerProtocols() {
  const distRoot = path.resolve(__dirname, '..', 'dist');
  const imagesRoot = path.resolve(imagesDirectory);
  const { readFile } = fs;

  protocol.handle('app', async (request) => {
    try {
      const requestUrl = new URL(request.url);
      if (requestUrl.host !== 'bundle') {
        return textResponse(404, 'Not found');
      }

      let relativePath = decodeURIComponent(requestUrl.pathname);
      if (!relativePath || relativePath === '/') {
        relativePath = '/index.html';
      }

      const target = path.resolve(distRoot, `.${relativePath.startsWith('/') ? relativePath : `/${relativePath}`}`);
      if (target !== distRoot && !target.startsWith(distRoot + path.sep)) {
        return textResponse(403, 'Forbidden');
      }

      const data = await readFile(target);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': contentTypeFor(target),
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EISDIR') {
        console.error('[app://] Failed to serve file:', error);
      }
      return textResponse(404, 'Not found');
    }
  });

  protocol.handle('media', async (request) => {
    try {
      const requestUrl = new URL(request.url);
      if (requestUrl.host !== 'product-images') {
        return textResponse(404, 'Not found');
      }

      let fileName = decodeURIComponent(requestUrl.pathname);
      fileName = fileName.replace(/^\/+/, '');
      if (!fileName || fileName !== path.basename(fileName) || fileName.includes('..')) {
        return textResponse(404, 'Not found');
      }

      const target = path.resolve(imagesRoot, fileName);
      if (path.dirname(target) !== imagesRoot) {
        return textResponse(404, 'Not found');
      }

      const data = await readFile(target);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': contentTypeFor(target),
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        },
      });
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn('[media://] Could not load image:', error.message);
      }
      return textResponse(404, 'Not found');
    }
  });
}

function configurePermissions() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!mainWindow || webContents !== mainWindow.webContents || permission !== 'media') {
      callback(false);
      return;
    }

    const mediaTypes = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
    const wantsVideo = mediaTypes.length === 0 || mediaTypes.includes('video');
    const requestingUrl = details?.requestingUrl || webContents.getURL();
    callback(wantsVideo && isAllowedPageUrl(requestingUrl));
  });

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    if (permission !== 'media') {
      return false;
    }
    if (webContents && mainWindow && webContents !== mainWindow.webContents) {
      return false;
    }

    const requestingUrl = details?.requestingUrl;
    if (requestingUrl) {
      return isAllowedPageUrl(requestingUrl);
    }
    return isTrustedPermissionOrigin(requestingOrigin);
  });
}

function publicErrorMessage(error) {
  if (error instanceof AppError) {
    return error.message;
  }

  switch (error?.code) {
    case 'ENOSPC':
      return 'There is not enough disk space to finish that request.';
    case 'EACCES':
    case 'EPERM':
      return 'The app could not write to that location. Check permissions and try again.';
    default:
      return 'Something went wrong while completing that request. Please try again.';
  }
}

function registerIpcHandlers() {
  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        if (!mainWindow || event.sender !== mainWindow.webContents) {
          throw new AppError('This request did not come from the ProductVision window.');
        }
        const data = await handler(event, ...args);
        return { ok: true, data };
      } catch (error) {
        console.error(`[ipc:${channel}]`, error);
        return { ok: false, error: publicErrorMessage(error) };
      }
    });
  };

  handle('products:list', () => database.getAllProducts());

  handle('products:create', (_event, productData, imageItems) =>
    database.createProduct(productData, imageItems),
  );

  handle('products:update', (_event, id, productData, newImages, removedEmbeddingIds) =>
    database.updateProduct(id, productData, newImages, removedEmbeddingIds),
  );

  handle('products:delete', (_event, id) => database.deleteProduct(id));

  handle('backup:export', async () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export catalog backup',
      defaultPath: path.join(app.getPath('documents'), `productvision-backup-${dateStamp}.json`),
      buttonLabel: 'Export backup',
      filters: [{ name: 'ProductVision backup (JSON)', extensions: ['json'] }],
      properties: ['createDirectory'],
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    const destination = path.extname(result.filePath) ? result.filePath : `${result.filePath}.json`;
    const payload = await database.buildBackupPayload();
    await fs.writeFile(destination, JSON.stringify(payload, null, 2), 'utf8');

    return {
      canceled: false,
      filePath: destination,
      productCount: payload.products.length,
    };
  });

  handle('backup:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import catalog backup',
      buttonLabel: 'Import backup',
      filters: [{ name: 'ProductVision backup (JSON)', extensions: ['json'] }],
      properties: ['openFile'],
    });

    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true };
    }

    const source = result.filePaths[0];
    const stats = await fs.stat(source);
    if (stats.size > MAX_BACKUP_FILE_BYTES) {
      throw new AppError('That backup file is too large to import (maximum 250 MB).');
    }

    let payload;
    try {
      payload = JSON.parse(await fs.readFile(source, 'utf8'));
    } catch {
      throw new AppError("That file isn't a valid ProductVision backup. Choose a .json backup exported from this app.");
    }

    const importResult = await database.importBackupPayload(payload);
    return {
      canceled: false,
      filePath: source,
      ...importResult,
    };
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  const windowOptions = {
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    backgroundColor: '#f4f1e8',
    title: APP_NAME,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  };

  if (fsSync.existsSync(iconPath)) {
    windowOptions.icon = iconPath;
  }

  mainWindow = new BrowserWindow(windowOptions);
  configurePermissions();

  const showWindow = () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  };

  mainWindow.once('ready-to-show', showWindow);
  const showFallback = setTimeout(showWindow, 3000);
  showFallback.unref?.();

  mainWindow.on('closed', () => {
    clearTimeout(showFallback);
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedPageUrl(url)) {
      event.preventDefault();
    }
  });

  const targetUrl = IS_DEV ? DEV_SERVER_URL : APP_URL;
  mainWindow.loadURL(targetUrl).catch((error) => {
    console.error('[main] Failed to load the app UI:', error);
  });
}

async function startApplication() {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.productvision.pos');
  }

  Menu.setApplicationMenu(null);

  const userDataDirectory = app.getPath('userData');
  imagesDirectory = path.join(userDataDirectory, 'product-images');
  const dbPath = path.join(userDataDirectory, 'products.db');

  database.initDatabase({ dbPath, imagesDir: imagesDirectory });
  console.log(`[main] Catalog data: ${userDataDirectory}`);

  registerProtocols();
  registerIpcHandlers();
  createWindow();
}

function reportFatalStartup(error) {
  console.error('[main] Fatal startup error:', error);
  dialog.showErrorBox(
    `${APP_NAME} could not start`,
    `The app could not open its local catalog.\n\n${error?.message || 'Unknown error'}\n\nIf the problem continues, close other copies of the app and restart Windows.`,
  );
  app.quit();
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(startApplication).catch(reportFatalStartup);

  app.on('activate', () => {
    if (app.isReady() && BrowserWindow.getAllWindows().length === 0 && imagesDirectory) {
      createWindow();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    database.closeDatabase();
  });
}
