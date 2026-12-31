import { runConvolution, runEdges, runFourier, runReport } from './engine/pipeline.ts';
import type { Settings } from './engine/pipeline.ts';
import type { Plane } from './engine/plane.ts';

/** The slow part of each tool. */
export const TASKS = { conv: runConvolution, edges: runEdges, fourier: runFourier, report: runReport };
export type Task = keyof typeof TASKS;
export type Result = ReturnType<(typeof TASKS)[Task]>;
export interface Request {
  task: Task;
  img: Plane;
  settings: Settings;
}

type Job = Request & { done: (r: Result) => void };

/** Runs one request at a time in a worker. While it works, only the newest request waits, so a slider never builds a queue. */
export class Runner {
  private worker: Worker | null;
  private now: Job | null = null;
  private next: Job | null = null;

  constructor() {
    const worker = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Result>) => this.finish(data);
    worker.onerror = () => { // its script could not be fetched: work on the page instead
      this.worker = null;
      worker.terminate();
      if (this.now) this.start(this.now);
    };
    this.worker = worker;
  }

  run(job: Job) {
    if (this.now) this.next = job;
    else this.start(job);
  }

  private start(job: Job) {
    this.now = job;
    const { task, img, settings } = job;
    if (this.worker) this.worker.postMessage({ task, img, settings } satisfies Request);
    else setTimeout(() => this.finish(TASKS[task](img, settings)));
  }

  private finish(result: Result) {
    const { done } = this.now!;
    this.now = null;
    const { next } = this;
    this.next = null;
    if (next) this.start(next);
    done(result);
  }
}
