import {
  BrowserMultiFormatOneDReader,
  BrowserQRCodeReader,
  BarcodeFormat,
} from '@zxing/browser';
import { DecodeHintType } from '@zxing/library';

const oneDHints = new Map();
oneDHints.set(DecodeHintType.POSSIBLE_FORMATS, [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
]);

const qrHints = new Map();
qrHints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);

const oneDReader = new BrowserMultiFormatOneDReader(oneDHints);
const qrReader = new BrowserQRCodeReader(qrHints);

export function decodeBarcodeFromCanvas(canvas) {
  for (const reader of [oneDReader, qrReader]) {
    try {
      const result = reader.decodeFromCanvas(canvas);
      const text = result?.getText?.();
      if (typeof text === 'string' && text.trim()) {
        return text.trim();
      }
    } catch {
      // A frame without a readable code is the normal case while scanning.
    }
  }
  return null;
}
