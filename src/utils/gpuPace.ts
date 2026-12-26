interface Queue {
  submit: (buffers: unknown) => void;
  onSubmittedWorkDone: () => Promise<unknown>;
}

const MAX_REST_MS = 1000;

/** The part of the time the graphics chip may be busy with us. 1 means no pauses. */
let share = 1;
let pieceSize = 0;
/** Cost of one batch of work for each unit of piece size, measured on this chip. */
let costPerUnit: number | null = null;
let patched = false;

/**
 * Models send their work to the graphics chip in batches, as fast as they can, and everything else that draws on
 * the screen has to wait behind them. Pauses let the others in between.
 *
 * With a piece size, there is a pause after each batch: for models that send one long run for each piece.
 * Without one, there is a rest after each run: for models that work in many short runs.
 */
export function setGpuPace(nextShare: number, nextPieceSize = 0): void {
  share = nextShare;
  pieceSize = nextPieceSize;
  const proto = (self as unknown as {GPUQueue?: {prototype: Queue}}).GPUQueue?.prototype;
  if (patched || share >= 1 || !proto || typeof SharedArrayBuffer === 'undefined') return;
  patched = true;

  const never = new Int32Array(new SharedArrayBuffer(4));
  // The chip goes on with what it already has while this worker waits
  const sleep = (ms: number) => {
    if (ms > 0) Atomics.wait(never, 0, 0, ms);
  };
  const submit = proto.submit;
  let batches = 0;
  let startedAt = 0;
  let pausedUntil = 0;

  proto.submit = function (this: Queue, buffers: unknown) {
    submit.call(this, buffers);
    if (share >= 1) return;
    if (batches === 0) startedAt = performance.now();
    const index = ++batches;
    const batchCost = pieceSize > 0 && costPerUnit !== null ? costPerUnit * pieceSize : null;

    void this.onSubmittedWorkDone().then(() => {
      // Only the end of the run tells how long its batches took
      if (index !== batches) return;
      const now = performance.now();
      const busy = now - startedAt;
      batches = 0;
      if (batchCost === null) {
        if (pieceSize > 0) costPerUnit = busy / index / pieceSize;
        sleep(Math.min(MAX_REST_MS, busy * (1 / share - 1)));
      } else if (now - pausedUntil > 2 * batchCost) {
        // Work had piled up behind the pauses, so they were too short and the chip was busy all the time
        costPerUnit = busy / index / pieceSize;
      }
    });

    if (batchCost !== null) {
      sleep(batchCost / share);
      pausedUntil = performance.now();
    }
  };
}
