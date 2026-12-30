import { MAX_UPLOAD_FILE_BYTES } from './constants.js';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const UPLOAD_MAX_EDGE = 1280;

export function productImageUrl(imagePath) {
  return `media://product-images/${encodeURIComponent(imagePath)}`;
}

export function drawVideoFrame(video, targetCanvas, maxEdge = 960) {
  const sourceWidth = video?.videoWidth || 0;
  const sourceHeight = video?.videoHeight || 0;
  if (!sourceWidth || !sourceHeight) {
    throw new Error('The camera frame is not ready yet.');
  }

  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = targetCanvas || document.createElement('canvas');

  if (canvas.width !== width) {
    canvas.width = width;
  }
  if (canvas.height !== height) {
    canvas.height = height;
  }

  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) {
    throw new Error('The image could not be prepared on this device.');
  }

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(video, 0, 0, width, height);
  return canvas;
}

export function waitForVideoFrame(video, timeoutMs = 3500) {
  if (!video) {
    return Promise.resolve(false);
  }

  const isReady = () =>
    video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
  if (isReady()) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('playing', onReady);
      resolve(value);
    };
    const onReady = () => {
      if (isReady()) {
        finish(true);
      }
    };

    const timer = setTimeout(() => finish(isReady()), timeoutMs);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('playing', onReady);
  });
}

export function canvasToJpegDataUrl(canvas, quality = 0.9) {
  return canvas.toDataURL('image/jpeg', quality);
}

export async function prepareImageFile(file) {
  if (!(file instanceof Blob)) {
    throw new Error('Choose a valid image file.');
  }

  const typeAllowed = file.type ? ALLOWED_MIME_TYPES.has(file.type) : ALLOWED_EXTENSIONS.test(file.name || '');
  if (!typeAllowed) {
    throw new Error(`"${file.name || 'This file'}" is not a JPG, PNG, or WebP image.`);
  }

  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    throw new Error(`"${file.name || 'This image'}" is larger than 25 MB. Choose a smaller file.`);
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`"${file.name || 'This image'}" could not be read. Try another JPG, PNG, or WebP file.`);
  }

  try {
    const sourceWidth = bitmap.width;
    const sourceHeight = bitmap.height;
    if (!sourceWidth || !sourceHeight) {
      throw new Error(`"${file.name || 'This image'}" has no readable image data.`);
    }

    const scale = Math.min(1, UPLOAD_MAX_EDGE / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('The image could not be prepared on this device.');
    }

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);

    return {
      canvas,
      dataUrl: canvasToJpegDataUrl(canvas, 0.9),
    };
  } finally {
    bitmap.close();
  }
}
