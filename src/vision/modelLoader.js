import * as tf from '@tensorflow/tfjs';
import * as mobilenet from '@tensorflow-models/mobilenet';

const MODEL_PATH = 'models/mobilenet_v2_1.0_224/model.json';

let modelPromise = null;

async function initialiseModel() {
  await tf.ready();

  let backend;
  try {
    const switched = await tf.setBackend('webgl');
    await tf.ready();
    if (!switched || tf.getBackend() !== 'webgl') {
      throw new Error('WebGL backend is not available.');
    }
    backend = tf.getBackend();
  } catch (webglError) {
    console.warn('[vision] WebGL unavailable, falling back to CPU.', webglError?.message || webglError);
    const switched = await tf.setBackend('cpu');
    await tf.ready();
    if (!switched) {
      throw new Error('No compatible TensorFlow.js backend is available on this device.');
    }
    backend = tf.getBackend();
  }

  const modelUrl = new URL(MODEL_PATH, document.baseURI).href;

  try {
    const model = await mobilenet.load({
      version: 2,
      alpha: 1.0,
      modelUrl,
      inputRange: [0, 1],
    });
    return { model, backend, modelUrl };
  } catch (error) {
    throw new Error(`The on-device vision model could not be loaded. ${error?.message || ''}`.trim());
  }
}

export function loadVisionModel() {
  if (!modelPromise) {
    modelPromise = initialiseModel().catch((error) => {
      modelPromise = null;
      throw error;
    });
  }
  return modelPromise;
}
