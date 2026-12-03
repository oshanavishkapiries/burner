import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { JobKind, JobSection, JobState, JobSummary } from "@barner/shared";

export const day = 86_400_000;
export type JobInput<P = unknown> = {
  kind: JobKind;
  title: string;
  params: P;
  inputFileIds?: string[];
};
export type Job = Omit<
  JobSummary,
  "outputs" | "queuePosition" | "videoFileId"
> & {
  params: unknown;
  errorDetail: string | null;
};
type Row = Omit<Job, "params" | "inputFileIds" | "outputFileIds"> & {
  paramsJson: string;
  inputsJson: string;
  outputsJson: string;
};
const columns = `id, kind, state, title, params_json AS paramsJson,
  input_file_ids_json AS inputsJson, output_file_ids_json AS outputsJson, progress,
  phase, eta_seconds AS etaSeconds, speed, wait_reason AS waitReason,
  error_summary AS errorSummary, error_detail AS errorDetail, attempt,
  parent_job_id AS parentJobId, created_at AS createdAt, started_at AS startedAt,
  finished_at AS finishedAt, note`;
const states: Record<JobState, readonly JobState[]> = {
  queued: ["waiting", "running", "failed", "cancelled"],
  waiting: ["running", "failed", "cancelled"],
  running: ["queued", "completed", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};
const filters: Record<JobSection, string> = {
  active: "state IN ('running', 'waiting') ORDER BY state, created_at, rowid",
  queued: "state = 'queued' ORDER BY created_at, rowid",
  history: "finished_at IS NOT NULL ORDER BY finished_at DESC, rowid DESC",
  recent: "1 ORDER BY created_at DESC, rowid DESC LIMIT 5",
};
function decode({ paramsJson, inputsJson, outputsJson, ...job }: Row): Job {
  return {
    ...job,
    params: JSON.parse(paramsJson) as unknown,
    inputFileIds: JSON.parse(inputsJson) as string[],
    outputFileIds: JSON.parse(outputsJson) as string[],
  };
}
export class JobRepository {
  constructor(
    readonly db: Database.Database,
    readonly now = Date.now,
  ) {}

  create(input: JobInput, parent?: Job, id: string = randomUUID()) {
    this.db
      .prepare(
        `INSERT INTO jobs
      (id, kind, state, title, params_json, input_file_ids_json, attempt, parent_job_id, created_at)
      VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.kind,
        input.title,
        JSON.stringify(input.params ?? null),
        JSON.stringify(input.inputFileIds ?? []),
        (parent?.attempt ?? 0) + 1,
        parent?.id ?? null,
        this.now(),
      );
    return this.get(id)!;
  }

  get(id: string) {
    const row = this.db
      .prepare(`SELECT ${columns} FROM jobs WHERE id = ?`)
      .get(id) as Row | undefined;
    return row && decode(row);
  }

  list(section: JobSection) {
    return (
      this.db
        .prepare(`SELECT ${columns} FROM jobs WHERE ${filters[section]}`)
        .all() as Row[]
    ).map(decode);
  }

  next(kind: JobKind, variant?: string, fallback = false) {
    const row = this.db
      .prepare(
        `SELECT ${columns} FROM jobs
      WHERE kind = ? AND state IN ('queued', 'waiting')
        AND (? = 1 OR coalesce(json_extract(params_json, '$.variant'), '') = coalesce(?, ''))
        ORDER BY created_at, rowid LIMIT 1`,
      )
      .get(kind, Number(fallback), variant ?? null) as Row | undefined;
    return row && decode(row);
  }

  queuePositions() {
    const rows = this.db
      .prepare(
        `SELECT id, row_number() OVER
      (PARTITION BY kind ORDER BY created_at, rowid) AS position
      FROM jobs WHERE state IN ('queued', 'waiting')`,
      )
      .all() as { id: string; position: number }[];
    return new Map(rows.map(({ id, position }) => [id, position]));
  }

  usingFile(id: string, exceptJobId?: string) {
    return (
      this.db
        .prepare(
          `SELECT jobs.id FROM jobs, json_each(input_file_ids_json)
      WHERE state IN ('queued', 'waiting', 'running') AND value = ?
        AND jobs.id IS NOT ? LIMIT 1`,
        )
        .get(id, exceptJobId ?? null) as { id: string } | undefined
    )?.id;
  }

  transition(
    id: string,
    state: JobState,
    options: {
      waitReason?: string;
      summary?: string;
      detail?: string;
      outputs?: string[];
    } = {},
  ) {
    const job = this.get(id);
    if (!job || !states[job.state].includes(state))
      throw new Error(`Invalid job transition: ${job?.state} → ${state}`);
    const now = this.now();
    const reset = state === "queued" || state === "running";
    this.db
      .prepare(
        `UPDATE jobs SET state = @state, wait_reason = @waitReason,
      started_at = @startedAt, finished_at = @finishedAt, note = @note,
      error_summary = @summary, error_detail = @detail, output_file_ids_json = @outputs,
      progress = @progress, phase = @phase, eta_seconds = @eta, speed = @speed
      WHERE id = @id`,
      )
      .run({
        id,
        state,
        waitReason: options.waitReason ?? null,
        startedAt:
          state === "running" ? now : state === "queued" ? null : job.startedAt,
        finishedAt: states[state].length === 0 ? now : null,
        note: state === "queued" ? "Interrupted by restart" : job.note,
        summary: options.summary ?? null,
        detail: options.detail ?? null,
        outputs: JSON.stringify(options.outputs ?? []),
        progress: state === "completed" ? 100 : reset ? 0 : job.progress,
        phase: reset ? null : job.phase,
        eta: state === "running" ? job.etaSeconds : null,
        speed: reset || states[state].length === 0 ? null : job.speed,
      });
    return this.get(id)!;
  }

  updateWaitReason(id: string, reason: string) {
    this.db
      .prepare(
        "UPDATE jobs SET wait_reason = ? WHERE id = ? AND state = 'waiting'",
      )
      .run(reason, id);
  }

  report(
    id: string,
    values: { progress?: number; phase?: string; eta?: number; speed?: string; note?: string },
  ) {
    this.db
      .prepare(
        `UPDATE jobs SET progress = coalesce(@progress, progress),
      phase = coalesce(@phase, phase), eta_seconds = coalesce(@eta, eta_seconds),
      speed = coalesce(@speed, speed), note = coalesce(@note, note) WHERE id = @id AND state = 'running'`,
      )
      .run({
        id,
        progress: Number.isFinite(values.progress)
          ? Math.min(100, Math.max(0, values.progress!))
          : null,
        phase: values.phase ?? null,
        eta: Number.isFinite(values.eta) ? Math.max(0, values.eta!) : null,
        speed: values.speed ?? null,
        note: values.note ?? null,
      });
  }

  clearHistory(before = Infinity) {
    return this.db.prepare("DELETE FROM jobs WHERE finished_at < ?").run(before)
      .changes;
  }
}
