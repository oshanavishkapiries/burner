import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  List,
  ListItem,
  Menu,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  Typography,
} from "@mui/material";
import { Link, useParams } from "react-router-dom";
import {
  formatBytes,
  jobEvents,
  type JobSummary,
  type JobState,
} from "@burner/shared";
import { copyText } from "../../clipboard.js";
import { SystemPanel } from "./SystemPanel.js";
import { KindIcon } from "../../brand/KindIcon.js";
import { EmptyJobsIllustration } from "../../brand/Illustrations.js";
import type { Api } from "../files/FilesPage.js";

const stateLabels: Record<JobState, string> = {
  queued: "Queued",
  waiting: "Waiting",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};
const kinds = {
  transfer: "Transfer",
  extract: "Extraction",
  analyse: "Analysis",
  preview: "Preview",
  burn: "Burn",
};
const sections = [
  ["active", "Active", "No running or waiting jobs."],
  ["queued", "Queue", "No jobs in the queue."],
  ["history", "History", "No finished jobs."],
] as const;
type JobLists = Record<(typeof sections)[number][0], JobSummary[]>;
type Details = { title: string; summary: string | null; detail: string | null };

function useJobs<T>(api: Api, recent = false) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState(false);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++request.current;
    try {
      const response = await api(
        recent ? "/api/jobs?section=recent" : "/api/jobs",
      );
      if (!response.ok) throw new Error();
      const result = (await response.json()) as T;
      if (current === request.current) {
        setData(result);
        setError(false);
      }
    } catch {
      if (current === request.current) setError(true);
    }
  }, [api, recent]);
  useEffect(() => {
    const source = new EventSource("/api/events");
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      timer ??= setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 40);
    }
    source.onopen = schedule;
    for (const event of [...jobEvents, "file.deleted", "file.updated"])
      source.addEventListener(event, schedule);
    void refresh();
    return () => {
      source.close();
      clearTimeout(timer);
      request.current++;
    };
  }, [refresh]);
  return { data, error, refresh };
}

function duration(seconds: number) {
  const time = Math.max(0, Math.ceil(seconds));
  if (time < 60) return `${time}s`;
  if (time < 3600) return `${Math.floor(time / 60)}m ${time % 60}s`;
  return `${Math.floor(time / 3600)}h ${Math.floor(time / 60) % 60}m`;
}

function JobRow({
  job,
  action,
  compact,
  selected,
}: {
  job: JobSummary;
  action?: ReactNode;
  compact?: boolean;
  selected?: boolean;
}) {
  const target = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) target.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const kind = kinds[job.kind];
  const elapsed =
    job.startedAt !== null && job.finishedAt !== null
      ? duration((job.finishedAt - job.startedAt) / 1000)
      : null;
  const results = job.outputs.map((file) => formatBytes(file.size)).join(" · ");
  const status = [
    job.state === "queued" && job.queuePosition
      ? `#${job.queuePosition} in ${kind.toLowerCase()} queue`
      : null,
    job.state === "running" ? job.phase : null,
    job.state === "running" ? job.speed : null,
    job.state === "running" && job.etaSeconds !== null
      ? `${duration(job.etaSeconds)} remaining`
      : null,
    job.state === "completed" ? results : null,
    job.state === "completed" && elapsed ? `Finished in ${elapsed}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const title = compact ? (
    <Typography
      component={Link}
      to={`/jobs/${job.id}`}
      color="inherit"
      sx={{
        fontWeight: 700,
        textDecoration: "none",
        overflowWrap: "anywhere",
        "&:hover": { textDecoration: "underline" },
      }}
    >
      {job.title}
    </Typography>
  ) : (
    <Typography
      component="h3"
      sx={{ fontWeight: 700, overflowWrap: "anywhere" }}
    >
      {job.title}
    </Typography>
  );
  return (
    <ListItem
      ref={target}
      id={compact ? undefined : job.id}
      disableGutters
      sx={{
        alignItems: "flex-start",
        gap: { xs: 1.25, sm: 2 },
        p: { xs: 1.5, sm: 2 },
        borderBottom: 1,
        borderColor: "divider",
        "&:last-child": { borderBottom: 0 },
        bgcolor: selected ? "action.selected" : undefined,
        scrollMargin: 16,
      }}
    >
      <KindIcon kind={job.kind} />
      <Stack gap={0.75} sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          {title}
          <Chip
            label={stateLabels[job.state]}
            size="small"
            color={
              job.state === "failed"
                ? "error"
                : job.state === "completed"
                  ? "success"
                  : job.state === "running"
                    ? "primary"
                    : job.state === "waiting"
                      ? "warning"
                      : "default"
            }
            variant={job.state === "running" ? "filled" : "outlined"}
          />
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {[kind, job.attempt > 1 ? `Attempt ${job.attempt}` : null, status]
            .filter(Boolean)
            .join(" · ")}
        </Typography>
        {job.state === "running" && (
          <Stack direction="row" gap={1} alignItems="center">
            <LinearProgress
              variant="determinate"
              value={job.progress}
              aria-label={`Progress for ${job.title}`}
              sx={{ flex: 1, height: 6, borderRadius: 4 }}
            />
            <Typography
              variant="caption"
              sx={{ minWidth: 32, textAlign: "right" }}
            >
              {Math.floor(job.progress)}%
            </Typography>
          </Stack>
        )}
        {job.waitReason && (
          <Typography variant="body2" color="text.secondary">
            {job.waitReason}
          </Typography>
        )}
        {job.errorSummary && (
          <Typography variant="body2" color="error.main">
            {job.errorSummary}
          </Typography>
        )}
        {job.note && (
          <Typography variant="body2" color="text.secondary">
            {job.note}
          </Typography>
        )}
      </Stack>
      {!compact && job.videoFileId && (
        <IconButton
          component={Link}
          to={`/videos/${job.videoFileId}`}
          aria-label="Open video"
          title="Open video"
          sx={{ flexShrink: 0 }}
        >
          <span className="material-symbols-rounded" aria-hidden="true">movie</span>
        </IconButton>
      )}
      {action}
    </ListItem>
  );
}

const listStyle = {
  border: 1,
  borderColor: "divider",
  borderRadius: "20px",
  overflow: "hidden",
};

export function RecentJobs({ api }: { api: Api }) {
  const { data, error, refresh } = useJobs<JobSummary[]>(api, true);
  if (!error && !data?.length) return null;
  return (
    <Stack
      component="section"
      gap={1}
      sx={{ width: "100%", maxWidth: 580, mt: 2 }}
    >
      <Typography variant="h6" component="h2">
        Recent jobs
      </Typography>
      {error && (
        <Alert
          severity="error"
          action={<Button onClick={() => void refresh()}>Retry</Button>}
        >
          Could not load recent jobs.
        </Alert>
      )}
      {!!data?.length && (
        <Paper elevation={0} sx={listStyle}>
          <List disablePadding aria-label="Recent jobs">
            {data.map((job) => (
              <JobRow key={job.id} job={job} compact />
            ))}
          </List>
        </Paper>
      )}
    </Stack>
  );
}

export function JobsPage({ api }: { api: Api }) {
  const { id } = useParams();
  const { data, error, refresh } = useJobs<JobLists>(api);
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement }>();
  const [confirm, setConfirm] = useState<JobSummary>();
  const [details, setDetails] = useState<Details>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = data ? [...data.active, ...data.queued, ...data.history] : [];
  const selected = rows.find((job) => job.id === menu?.id);

  async function mutate(path: string, method: "POST" | "DELETE") {
    setBusy(true);
    try {
      const response = await api(path, {
        method,
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const { message } = (await response.json()) as { message?: string };
        throw new Error(message);
      }
    } catch (error) {
      setNotice(
        error instanceof Error && error.message
          ? error.message
          : "Could not update jobs. Try again.",
      );
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  async function showDetails(job: JobSummary) {
    try {
      const response = await api(`/api/jobs/${job.id}/details`);
      if (!response.ok) throw new Error();
      const result = (await response.json()) as Omit<Details, "title">;
      setDetails({ ...result, title: job.title });
    } catch {
      setNotice("Could not load job details.");
    }
  }

  async function copy(value: string, message: string) {
    try {
      await copyText(value);
      setNotice(message);
    } catch {
      setNotice("Could not access the clipboard.");
    }
  }

  const job = selected;
  const source = job?.videoFileId;
  return (
    <Stack
      component="main"
      gap={3}
      sx={{
        maxWidth: 960,
        mx: "auto",
        px: { xs: 2, sm: 4 },
        py: { xs: 3, sm: 4 },
      }}
    >
      <Typography component="h1" variant="h4">
        Jobs
      </Typography>
      {error && (
        <Alert
          severity="error"
          action={<Button onClick={() => void refresh()}>Retry</Button>}
        >
          Could not load jobs.
        </Alert>
      )}
      {!data && !error && <LinearProgress aria-label="Loading jobs" />}
      {data && id && !rows.some((job) => job.id === id) && (
        <Alert severity="info">Job not found.</Alert>
      )}
      {data && sections.every(([key]) => data[key].length === 0) && (
        <Stack alignItems="center" gap={1} sx={{ py: 2, textAlign: "center" }}>
          <EmptyJobsIllustration />
          <Typography>No jobs yet.</Typography>
          <Typography variant="body2" color="text.secondary">
            Add a video on Home and its transfer, analysis and burns show up here.
          </Typography>
        </Stack>
      )}
      {data &&
        sections.map(([key, title, empty]) => (
          <Stack key={key} component="section" aria-label={title} gap={1}>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
            >
              <Typography component="h2" variant="h6">
                {title}
              </Typography>
              {key === "history" && data.history.length > 0 && (
                <Button
                  disabled={busy}
                  onClick={() => void mutate("/api/jobs/history", "DELETE")}
                >
                  Clear history
                </Button>
              )}
            </Stack>
            <Paper elevation={0} sx={listStyle}>
              {data[key].length ? (
                <List disablePadding>
                  {data[key].map((job) => (
                    <JobRow
                      key={job.id}
                      job={job}
                      selected={id === job.id}
                      action={
                        <IconButton
                          aria-label={`Actions for ${job.title}`}
                          aria-haspopup="menu"
                          disabled={busy}
                          onClick={(event) =>
                            setMenu({ id: job.id, anchor: event.currentTarget })
                          }
                        >
                          <span
                            className="material-symbols-rounded"
                            aria-hidden="true"
                          >
                            more_vert
                          </span>
                        </IconButton>
                      }
                    />
                  ))}
                </List>
              ) : (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ p: 2 }}
                >
                  {empty}
                </Typography>
              )}
            </Paper>
          </Stack>
        ))}
      <SystemPanel api={api} />
      <Menu
        anchorEl={menu?.anchor}
        open={Boolean(job && menu?.anchor.isConnected)}
        onClose={() => setMenu(undefined)}
      >
        {job && job.finishedAt === null && (
          <MenuItem
            onClick={() => {
              setMenu(undefined);
              if (job.state === "running") setConfirm(job);
              else void mutate(`/api/jobs/${job.id}/cancel`, "POST");
            }}
          >
            Cancel
          </MenuItem>
        )}
        {job && (job.state === "failed" || job.state === "cancelled") && (
          <MenuItem
            onClick={() => {
              setMenu(undefined);
              void mutate(`/api/jobs/${job.id}/retry`, "POST");
            }}
          >
            Retry
          </MenuItem>
        )}
        {job && (
          <MenuItem
            onClick={() => {
              setMenu(undefined);
              void showDetails(job);
            }}
          >
            Details
          </MenuItem>
        )}
        {job?.state === "completed" &&
          job.outputs.flatMap((file) =>
            file.link?.url &&
            (file.link.expiresAt === null || file.link.expiresAt > Date.now())
              ? [
                  <MenuItem
                    key={file.id + "-download"}
                    component="a"
                    href={file.link.url}
                    onClick={() => setMenu(undefined)}
                  >
                    {job.outputs.length === 1
                      ? "Download"
                      : `Download ${file.name}`}
                  </MenuItem>,
                  <MenuItem
                    key={file.id + "-copy"}
                    onClick={() => {
                      setMenu(undefined);
                      void copy(
                        file.link!.url!,
                        "Link copied. Anyone with the link can download this file.",
                      );
                    }}
                  >
                    {job.outputs.length === 1
                      ? "Copy link"
                      : `Copy link for ${file.name}`}
                  </MenuItem>,
                ]
              : [],
          )}
        {job?.state === "completed" && source && (
          <MenuItem
            component={Link}
            to={`/videos/${source}`}
            onClick={() => setMenu(undefined)}
          >
            Open video
          </MenuItem>
        )}
      </Menu>
      <Dialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(undefined)}
        aria-labelledby="cancel-job-title"
      >
        <DialogTitle id="cancel-job-title">Cancel running job?</DialogTitle>
        <DialogContent>
          {confirm?.title} will stop and its temporary data will be deleted.
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(undefined)}>Keep running</Button>
          <Button
            color="error"
            onClick={() => {
              if (confirm)
                void mutate(`/api/jobs/${confirm.id}/cancel`, "POST");
              setConfirm(undefined);
            }}
          >
            Cancel job
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={Boolean(details)}
        onClose={() => setDetails(undefined)}
        fullWidth
        maxWidth="sm"
        aria-labelledby="job-details-title"
      >
        <DialogTitle id="job-details-title">Job details</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontWeight: 700 }}>{details?.title}</Typography>
          <Typography color="text.secondary">
            {details?.summary ?? "No error reported."}
          </Typography>
          {details?.detail && (
            <Box
              component="pre"
              sx={{
                p: 2,
                bgcolor: "action.hover",
                borderRadius: 2,
                maxHeight: 360,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                overflow: "auto",
              }}
            >
              {details.detail}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          {details?.detail && (
            <Button onClick={() => void copy(details.detail!, "Log copied")}>
              Copy log
            </Button>
          )}
          <Button onClick={() => setDetails(undefined)}>Close</Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={Boolean(notice)}
        message={notice}
        autoHideDuration={4500}
        onClose={() => setNotice("")}
      />
    </Stack>
  );
}
