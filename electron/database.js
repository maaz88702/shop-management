'use strict';

const crypto = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const Database = require('better-sqlite3');

const APP_NAME = 'ProductVision POS';
const BACKUP_FORMAT = 1;
const MAX_IMAGES_PER_PRODUCT = 12;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_BACKUP_PRODUCTS = 5000;
const MAX_NAME_LENGTH = 120;
const MAX_SKU_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 2000;

const MIME_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const EXTENSION_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

class AppError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AppError';
  }
}

let db = null;
let imagesDirectory = '';

function initDatabase({ dbPath, imagesDir }) {
  imagesDirectory = imagesDir;
  fsSync.mkdirSync(imagesDirectory, { recursive: true });

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'PKR',
      sku TEXT UNIQUE,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS product_embeddings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      image_path TEXT NOT NULL,
      embedding_json TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_product_embeddings_product_id
      ON product_embeddings(product_id);
  `);
}

function closeDatabase() {
  if (db && db.open) {
    db.close();
  }
  db = null;
}

function requireDatabase() {
  if (!db) {
    throw new Error('Database has not been initialized.');
  }
  return db;
}

function normalizeId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('The product identifier is invalid.');
  }
  return id;
}

function normalizeProductData(input) {
  if (!input || typeof input !== 'object') {
    throw new AppError('Product details are missing.');
  }

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) {
    throw new AppError('Enter a product name.');
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new AppError(`Product names can be up to ${MAX_NAME_LENGTH} characters.`);
  }

  const rawPrice = typeof input.price === 'string' ? input.price.trim() : input.price;
  if (rawPrice === '' || rawPrice === null || rawPrice === undefined) {
    throw new AppError('Enter a price.');
  }
  const price = Number(rawPrice);
  if (!Number.isFinite(price) || price < 0 || price > 1000000000) {
    throw new AppError('Enter a valid price of zero or more.');
  }

  const rawCurrency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : '';
  const currency = rawCurrency || 'PKR';
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new AppError('Choose a valid three-letter currency code.');
  }

  const sku = typeof input.sku === 'string' ? input.sku.trim() : '';
  if (sku.length > MAX_SKU_LENGTH) {
    throw new AppError(`SKU or barcode can be up to ${MAX_SKU_LENGTH} characters.`);
  }

  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new AppError(`Descriptions can be up to ${MAX_DESCRIPTION_LENGTH.toLocaleString('en-US')} characters.`);
  }

  return {
    name,
    price: Math.round(price * 100) / 100,
    currency,
    sku: sku || null,
    description,
  };
}

function normalizeEmbedding(value) {
  if (!Array.isArray(value) || value.length < 16 || value.length > 8192) {
    throw new AppError('A recognition signature is missing or invalid. Try adding the photo again.');
  }

  const normalized = new Array(value.length);
  let squaredNorm = 0;

  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    if (typeof entry !== 'number' || !Number.isFinite(entry)) {
      throw new AppError('A recognition signature is missing or invalid. Try adding the photo again.');
    }
    normalized[index] = entry;
    squaredNorm += entry * entry;
  }

  if (!(squaredNorm > 0)) {
    throw new AppError('A recognition signature is missing or invalid. Try adding the photo again.');
  }

  return normalized;
}

function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) {
    return null;
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'image/png';
  }

  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function decodeDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') {
    throw new AppError('One of the photos is not a valid image.');
  }

  const commaIndex = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || commaIndex === -1) {
    throw new AppError('One of the photos is not a valid image.');
  }

  const metadata = dataUrl.slice(5, commaIndex);
  const [declaredMime, encoding] = metadata.split(';');
  if (encoding !== 'base64' || !MIME_EXTENSIONS[declaredMime]) {
    throw new AppError('Photos must be JPG, PNG, or WebP images.');
  }

  const base64 = dataUrl.slice(commaIndex + 1).replace(/\s+/g, '');
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new AppError('One of the photos is not a valid image.');
  }

  return Buffer.from(base64, 'base64');
}

function normalizeImageInput(item) {
  if (!item || typeof item !== 'object') {
    throw new AppError('One of the photos is not a valid image.');
  }

  let buffer;
  if (typeof item.dataUrl === 'string') {
    buffer = decodeDataUrl(item.dataUrl);
  } else if (item.buffer) {
    if (Buffer.isBuffer(item.buffer)) {
      buffer = item.buffer;
    } else if (ArrayBuffer.isView(item.buffer)) {
      buffer = Buffer.from(item.buffer.buffer, item.buffer.byteOffset, item.buffer.byteLength);
    } else if (item.buffer instanceof ArrayBuffer) {
      buffer = Buffer.from(item.buffer);
    } else {
      throw new AppError('One of the photos is not a valid image.');
    }
  } else {
    throw new AppError('One of the photos is not a valid image.');
  }

  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    throw new AppError('Each photo must be smaller than 10 MB.');
  }

  const mimeType = detectImageMime(buffer);
  if (!mimeType) {
    throw new AppError('Photos must be valid JPG, PNG, or WebP images.');
  }

  return {
    buffer,
    mimeType,
    extension: MIME_EXTENSIONS[mimeType],
    embedding: normalizeEmbedding(item.embedding),
  };
}

function parseStoredEmbedding(json) {
  try {
    const parsed = JSON.parse(json);
    if (
      Array.isArray(parsed) &&
      parsed.length >= 16 &&
      parsed.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function mapEmbeddingRow(row) {
  const embedding = parseStoredEmbedding(row.embedding_json);
  if (!embedding) {
    return null;
  }

  return {
    id: row.id,
    productId: row.product_id,
    imagePath: row.image_path,
    embedding,
  };
}

function mapProduct(row, embeddingRows) {
  const embeddings = [];
  for (const embeddingRow of embeddingRows) {
    const embedding = mapEmbeddingRow(embeddingRow);
    if (embedding) {
      embeddings.push(embedding);
    } else {
      console.warn(`[database] Skipping unreadable embedding ${embeddingRow.id} for product ${row.id}.`);
    }
  }

  return {
    id: row.id,
    name: row.name,
    price: row.price,
    currency: row.currency,
    sku: row.sku || '',
    description: row.description || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    embeddings,
  };
}

function getAllProducts() {
  const database = requireDatabase();
  const productRows = database
    .prepare('SELECT * FROM products ORDER BY updated_at DESC, id DESC')
    .all();
  const embeddingRows = database
    .prepare('SELECT id, product_id, image_path, embedding_json FROM product_embeddings ORDER BY id ASC')
    .all();

  const embeddingsByProduct = new Map();
  for (const row of embeddingRows) {
    const list = embeddingsByProduct.get(row.product_id);
    if (list) {
      list.push(row);
    } else {
      embeddingsByProduct.set(row.product_id, [row]);
    }
  }

  return productRows.map((row) => mapProduct(row, embeddingsByProduct.get(row.id) || []));
}

function getProductById(id) {
  const database = requireDatabase();
  const row = database.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!row) {
    return null;
  }

  const embeddingRows = database
    .prepare('SELECT id, product_id, image_path, embedding_json FROM product_embeddings WHERE product_id = ? ORDER BY id ASC')
    .all(id);

  return mapProduct(row, embeddingRows);
}

function ensureSkuAvailable(sku, excludeId = null) {
  if (!sku) {
    return;
  }

  const database = requireDatabase();
  const existing = excludeId === null
    ? database.prepare('SELECT id FROM products WHERE sku = ? COLLATE NOCASE').get(sku)
    : database.prepare('SELECT id FROM products WHERE sku = ? COLLATE NOCASE AND id != ?').get(sku, excludeId);

  if (existing) {
    throw new AppError('That SKU or barcode is already assigned to another product.');
  }
}

function mapWriteError(error) {
  if (error instanceof AppError) {
    return error;
  }
  if (error && typeof error.code === 'string' && error.code.startsWith('SQLITE_CONSTRAINT')) {
    return new AppError('That SKU or barcode is already assigned to another product.');
  }
  return error;
}

function absoluteImagePath(fileName) {
  return path.join(imagesDirectory, path.basename(String(fileName)));
}

async function writeImageFile(image) {
  const fileName = `${crypto.randomUUID()}${image.extension}`;
  await fs.writeFile(absoluteImagePath(fileName), image.buffer, { flag: 'wx' });
  return fileName;
}

async function removeImageFiles(fileNames) {
  await Promise.all(
    fileNames.map(async (fileName) => {
      try {
        await fs.unlink(absoluteImagePath(fileName));
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.warn(`[database] Could not remove image ${fileName}: ${error.message}`);
        }
      }
    }),
  );
}

async function createProduct(rawProduct, rawImages = []) {
  const database = requireDatabase();
  const product = normalizeProductData(rawProduct);

  if (!Array.isArray(rawImages)) {
    throw new AppError('The photo list is invalid.');
  }
  if (rawImages.length > MAX_IMAGES_PER_PRODUCT) {
    throw new AppError(`A product can have up to ${MAX_IMAGES_PER_PRODUCT} reference photos.`);
  }

  const images = rawImages.map(normalizeImageInput);
  const savedFiles = [];
  let productId;

  try {
    for (const image of images) {
      savedFiles.push(await writeImageFile(image));
    }

    const insertProduct = database.prepare(`
      INSERT INTO products (name, price, currency, sku, description)
      VALUES (@name, @price, @currency, @sku, @description)
    `);
    const insertEmbedding = database.prepare(`
      INSERT INTO product_embeddings (product_id, image_path, embedding_json)
      VALUES (?, ?, ?)
    `);

    const transaction = database.transaction(() => {
      ensureSkuAvailable(product.sku);
      const result = insertProduct.run(product);
      const newId = Number(result.lastInsertRowid);
      images.forEach((image, index) => {
        insertEmbedding.run(newId, savedFiles[index], JSON.stringify(image.embedding));
      });
      return newId;
    });

    productId = transaction();
  } catch (error) {
    await removeImageFiles(savedFiles);
    throw mapWriteError(error);
  }

  return getProductById(productId);
}

async function updateProduct(rawId, rawProduct, rawNewImages = [], rawRemovedIds = []) {
  const database = requireDatabase();
  const id = normalizeId(rawId);
  const existing = getProductById(id);
  if (!existing) {
    throw new AppError('This product no longer exists. Refresh the catalog and try again.');
  }

  const product = normalizeProductData(rawProduct);

  if (!Array.isArray(rawNewImages)) {
    throw new AppError('The new photo list is invalid.');
  }
  if (rawRemovedIds !== undefined && rawRemovedIds !== null && !Array.isArray(rawRemovedIds)) {
    throw new AppError('The removed photo list is invalid.');
  }

  const removedIds = [...new Set((rawRemovedIds || []).map(normalizeId))];
  let removedRows = [];
  if (removedIds.length > 0) {
    const placeholders = removedIds.map(() => '?').join(', ');
    removedRows = database
      .prepare(`SELECT id, image_path FROM product_embeddings WHERE product_id = ? AND id IN (${placeholders})`)
      .all(id, ...removedIds);
  }

  const newImages = rawNewImages.map(normalizeImageInput);
  const currentCountRow = database
    .prepare('SELECT COUNT(*) AS count FROM product_embeddings WHERE product_id = ?')
    .get(id);
  const resultingCount = currentCountRow.count - removedRows.length + newImages.length;
  if (resultingCount > MAX_IMAGES_PER_PRODUCT) {
    throw new AppError(`A product can have up to ${MAX_IMAGES_PER_PRODUCT} reference photos.`);
  }

  const savedFiles = [];

  try {
    for (const image of newImages) {
      savedFiles.push(await writeImageFile(image));
    }

    const updateProductRow = database.prepare(`
      UPDATE products
      SET name = @name,
          price = @price,
          currency = @currency,
          sku = @sku,
          description = @description,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = @id
    `);
    const deleteEmbedding = database.prepare(
      'DELETE FROM product_embeddings WHERE product_id = ? AND id = ?',
    );
    const insertEmbedding = database.prepare(`
      INSERT INTO product_embeddings (product_id, image_path, embedding_json)
      VALUES (?, ?, ?)
    `);

    const transaction = database.transaction(() => {
      const stillExists = database.prepare('SELECT id FROM products WHERE id = ?').get(id);
      if (!stillExists) {
        throw new AppError('This product no longer exists. Refresh the catalog and try again.');
      }

      ensureSkuAvailable(product.sku, id);
      updateProductRow.run({ ...product, id });

      for (const row of removedRows) {
        deleteEmbedding.run(id, row.id);
      }

      newImages.forEach((image, index) => {
        insertEmbedding.run(id, savedFiles[index], JSON.stringify(image.embedding));
      });
    });

    transaction();
  } catch (error) {
    await removeImageFiles(savedFiles);
    throw mapWriteError(error);
  }

  if (removedRows.length > 0) {
    await removeImageFiles(removedRows.map((row) => row.image_path));
  }

  return getProductById(id);
}

async function deleteProduct(rawId) {
  const database = requireDatabase();
  const id = normalizeId(rawId);
  const existing = getProductById(id);
  if (!existing) {
    throw new AppError('This product no longer exists. Refresh the catalog and try again.');
  }

  const fileRows = database
    .prepare('SELECT image_path FROM product_embeddings WHERE product_id = ?')
    .all(id);

  database.prepare('DELETE FROM products WHERE id = ?').run(id);
  await removeImageFiles(fileRows.map((row) => row.image_path));

  return { id, name: existing.name };
}

async function buildBackupPayload() {
  const products = getAllProducts();
  const backupProducts = [];

  for (const product of products) {
    const images = [];

    for (const embedding of product.embeddings) {
      try {
        const buffer = await fs.readFile(absoluteImagePath(embedding.imagePath));
        const mimeType = detectImageMime(buffer);
        if (!mimeType) {
          console.warn(`[backup] Skipping unreadable image ${embedding.imagePath}.`);
          continue;
        }
        images.push({
          mimeType,
          dataBase64: buffer.toString('base64'),
          embedding: embedding.embedding,
        });
      } catch (error) {
        console.warn(`[backup] Skipping missing image ${embedding.imagePath}: ${error.message}`);
      }
    }

    backupProducts.push({
      name: product.name,
      price: product.price,
      currency: product.currency,
      sku: product.sku || '',
      description: product.description || '',
      images,
    });
  }

  return {
    app: APP_NAME,
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    products: backupProducts,
  };
}

function normalizeBackupImage(rawImage) {
  if (!rawImage || typeof rawImage !== 'object') {
    throw new AppError('A photo in this backup is invalid.');
  }
  if (typeof rawImage.dataBase64 !== 'string' || !MIME_EXTENSIONS[rawImage.mimeType]) {
    throw new AppError('A photo in this backup is invalid.');
  }
  const base64 = rawImage.dataBase64.replace(/\s+/g, '');
  return {
    dataUrl: `data:${rawImage.mimeType};base64,${base64}`,
    embedding: rawImage.embedding,
  };
}

async function importBackupPayload(payload) {
  if (!payload || typeof payload !== 'object' || payload.app !== APP_NAME) {
    throw new AppError('That file is not a ProductVision POS backup.');
  }
  if (payload.format !== BACKUP_FORMAT) {
    throw new AppError('This backup was created by an unsupported version of ProductVision POS.');
  }
  if (!Array.isArray(payload.products)) {
    throw new AppError('The backup file is missing its product list.');
  }
  if (payload.products.length > MAX_BACKUP_PRODUCTS) {
    throw new AppError('This backup is too large to import.');
  }

  let imported = 0;
  let skipped = 0;

  for (const entry of payload.products) {
    try {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.images)) {
        throw new AppError('The product entry is invalid.');
      }

      const images = [];
      for (const rawImage of entry.images) {
        try {
          images.push(normalizeBackupImage(rawImage));
        } catch (error) {
          console.warn('[import] Skipping an unreadable photo in the backup.', error.message);
        }
      }

      await createProduct(
        {
          name: entry.name,
          price: entry.price,
          currency: entry.currency,
          sku: entry.sku,
          description: entry.description,
        },
        images,
      );
      imported += 1;
    } catch (error) {
      skipped += 1;
      console.warn(`[import] Skipped backup product: ${error.message}`);
    }
  }

  return { imported, skipped };
}

module.exports = {
  AppError,
  initDatabase,
  closeDatabase,
  getAllProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  buildBackupPayload,
  importBackupPayload,
};
