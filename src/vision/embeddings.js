import * as tf from '@tensorflow/tfjs';
import { loadVisionModel } from './modelLoader.js';

export async function extractEmbedding(source) {
  const { model } = await loadVisionModel();

  const embedding = tf.tidy(() => {
    const output = model.infer(source, true);
    const values = output.dataSync();
    const result = new Array(values.length);
    for (let index = 0; index < values.length; index += 1) {
      result[index] = values[index];
    }
    return result;
  });

  if (!embedding || embedding.length === 0) {
    throw new Error('The vision model did not return a recognition signature for this image.');
  }

  return embedding;
}
