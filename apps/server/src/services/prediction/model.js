// The prediction network (module 07): TensorFlow.js, pure-JS CPU backend (no native build, so
// it runs the same on Windows, Ubuntu and Alpine). Two heads: next bottleneck machine, cause.
import * as tf from '@tensorflow/tfjs';
import { CAUSE_VALUES } from '@factoryflow/shared';

// No "install tfjs-node" banner: the pure-JS backend is a deliberate choice.
tf.env().set('PROD', true);

export function buildModel(inputSize, machines) {
  const input = tf.input({ shape: [inputSize] });
  let h = tf.layers.dense({ units: 64, activation: 'relu' }).apply(input);
  h = tf.layers.dropout({ rate: 0.1 }).apply(h);
  h = tf.layers.dense({ units: 32, activation: 'relu' }).apply(h);
  const machine = tf.layers
    .dense({ units: machines, activation: 'softmax', name: 'machine' })
    .apply(h);
  const cause = tf.layers
    .dense({ units: CAUSE_VALUES.length, activation: 'softmax', name: 'cause' })
    .apply(h);
  const model = tf.model({ inputs: input, outputs: [machine, cause] });
  model.compile({
    optimizer: tf.train.adam(0.003),
    loss: ['categoricalCrossentropy', 'categoricalCrossentropy'],
  });
  return model;
}

/** Train on labelled samples ({ x, label }). */
export async function fitModel(model, samples, machines, { epochs = 20 } = {}) {
  const xs = tf.tensor2d(samples.map((s) => s.x));
  const ym = tf.oneHot(
    tf.tensor1d(
      samples.map((s) => s.label.machine),
      'int32',
    ),
    machines,
  );
  const yc = tf.oneHot(
    tf.tensor1d(
      samples.map((s) => s.label.cause),
      'int32',
    ),
    CAUSE_VALUES.length,
  );
  try {
    await model.fit(xs, [ym, yc], { epochs, batchSize: 64, shuffle: true, verbose: 0 });
  } finally {
    tf.dispose([xs, ym, yc]);
  }
}

/** Predictions for samples: [{ t, machine, probability, cause, causeProbability, current }]. */
export function predictSamples(model, samples) {
  if (!samples.length) return [];
  return tf.tidy(() => {
    const [pm, pc] = model.predict(tf.tensor2d(samples.map((s) => s.x)));
    const m = pm.arraySync();
    const c = pc.arraySync();
    return samples.map((s, i) => {
      const machine = m[i].indexOf(Math.max(...m[i]));
      const cause = c[i].indexOf(Math.max(...c[i]));
      return {
        t: s.t,
        machine,
        probability: m[i][machine],
        cause,
        causeProbability: c[i][cause],
        current: s.current,
      };
    });
  });
}

/** Model → plain JSON (topology, weight specs, weights as base64) for GridFS. */
export async function serialiseModel(model) {
  let artifacts;
  await model.save(
    tf.io.withSaveHandler(async (a) => {
      artifacts = a;
      return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: 'JSON' } };
    }),
  );
  return {
    modelTopology: artifacts.modelTopology,
    weightSpecs: artifacts.weightSpecs,
    weightData: Buffer.from(artifacts.weightData).toString('base64'),
  };
}

export async function loadModel(json) {
  const buf = Buffer.from(json.weightData, 'base64');
  return tf.loadLayersModel(
    tf.io.fromMemory({
      modelTopology: json.modelTopology,
      weightSpecs: json.weightSpecs,
      weightData: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    }),
  );
}
