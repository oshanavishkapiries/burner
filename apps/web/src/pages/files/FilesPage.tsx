import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  LinearProgress,
  Menu,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { Link } from "react-router-dom";
import {
  formatBytes,
  libraryEvents,
  type FileKind,
  type LibraryFile,
  type StorageUsage,
} from "@barner/shared";
import { LinkSettings } from "./LinkSettings.js";

export type Api = (path: string, init?: RequestInit) => Promise<Response>;

const kinds = [
  ["all", "All"],
  ["video", "Videos"],
  ["subtitle", "Subtitles"],
  ["output", "Outputs"],
  ["preview", "Previews"],
] as const;
const labels: Record<FileKind, string> = {
  video: "Video",
  subtitle: "Subtitle",
  output: "Output",
  preview: "Preview",
};
const icons: Record<FileKind, string> = {
  video: "movie",
  subtitle: "subtitles",
  output: "video_file",
  preview: "play_circle",
};
const day = 86_400_000;

function Icon({ children }: { children: string }) {
  return (
    <span aria-hidden className="material-symbols-rounded">
      {children}
    </span>
  );
}

function retention(file: LibraryFile, now: number) {
  if (file.status === "missing") return "Missing";
  if (file.pinned) return "Pinned";
  if (file.deletesAt === null) return "Auto-delete off";
  const remaining = file.deletesAt - now;
  if (remaining <= 0) return "Due for deletion";
  const days = Math.ceil(remaining / day);
  return `Deletes in ${days} ${days === 1 ? "day" : "days"}`;
}

function StorageMeter({ usage }: { usage: StorageUsage }) {
  const meter = (bytes: number) =>
    usage.budget > 0 ? Math.min(100, (100 * bytes) / usage.budget) : 0;
  const used = meter(usage.used);
  return (
    <Paper
      component="section"
      aria-label="Storage usage"
      elevation={0}
      sx={{
        p: { xs: 2, sm: 2.5 },
        border: 1,
        borderColor: "divider",
        borderRadius: "24px",
      }}
    >
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="baseline"
        flexWrap="wrap"
        gap={1}
        mb={1.5}
      >
        <Typography component="h2" variant="h6">
          Storage
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {formatBytes(usage.budget)} effective limit
        </Typography>
      </Stack>
      <LinearProgress
        variant="buffer"
        value={used}
        valueBuffer={meter(usage.used + usage.reserved)}
        aria-label="Storage used"
        sx={{
          height: 8,
          borderRadius: 4,
          bgcolor: "action.hover",
          "& .MuiLinearProgress-dashed": { display: "none" },
        }}
      />
      <Stack direction="row" flexWrap="wrap" gap={{ xs: 1.5, sm: 3 }} mt={1.5}>
        {(
          [
            [usage.used, "used", "primary.main"],
            [usage.reserved, "reserved", "primary.light"],
            [usage.available, "available", "action.disabled"],
          ] as const
        ).map(([bytes, label, color]) => (
          <Stack key={label} direction="row" gap={0.75} alignItems="center">
            <Box
              aria-hidden
              sx={{ width: 8, height: 8, bgcolor: color, borderRadius: "50%" }}
            />
            <Typography variant="body2" color="text.secondary">
              <Box component="span" color="text.primary" fontWeight={500}>
                {formatBytes(bytes)}
              </Box>{" "}
              {label}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}

type Failure = { message: string; jobId?: string };
async function copyText(value: string) {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const input = document.createElement("textarea");
  input.value = value;
  input.style.position = "fixed";
  input.style.opacity = "0";
  input.setAttribute("readonly", "");
  document.body.append(input);
  const previous = document.activeElement;
  try {
    input.select();
    if (!document.execCommand("copy")) throw new Error("Clipboard unavailable");
  } finally {
    input.remove();
    if (previous instanceof HTMLElement) previous.focus();
  }
}

export function FilesPage({ api }: { api: Api }) {
  const [files, setFiles] = useState<LibraryFile[]>();
  const [now, setNow] = useState(Date.now);
  const [usage, setUsage] = useState<StorageUsage>();
  const [kind, setKind] = useState<FileKind | "all">("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement }>();
  const [settings, setSettings] = useState<string>();
  const [confirm, setConfirm] = useState<string[]>();
  const [failure, setFailure] = useState<Failure>();
  const [toast, setToast] = useState("");
  const [loadingError, setLoadingError] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const [list, meter] = await Promise.all([
        api("/api/files"),
        api("/api/storage"),
      ]);
      if (!list.ok || !meter.ok) throw new Error();
      const [rows, bytes] = await Promise.all([
        list.json() as Promise<LibraryFile[]>,
        meter.json() as Promise<StorageUsage>,
      ]);
      if (id !== requestId.current) return;
      setFiles(rows);
      setUsage(bytes);
      setSelected((selection) =>
        selection.filter((fileId) => rows.some((file) => file.id === fileId)),
      );
      setLoadingError(false);
    } catch {
      if (id === requestId.current) setLoadingError(true);
    }
  }, [api]);

  useEffect(() => {
    const events = new EventSource("/api/events");
    const clock = setInterval(() => setNow(Date.now()), 60_000);
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 40);
    }
    events.onopen = schedule;
    for (const event of libraryEvents) events.addEventListener(event, schedule);
    void refresh();
    return () => {
      events.close();
      clearInterval(clock);
      clearTimeout(timer);
      requestId.current++;
    };
  }, [refresh]);

  const menuFile = files?.find((file) => file.id === menu?.id);
  const settingsFile = files?.find(
    (file) => file.id === settings && file.status === "ready",
  );
  const query = search.trim().normalize("NFC").toLowerCase();
  const shown = files?.filter(
    (file) =>
      (kind === "all" || kind === file.kind) &&
      file.name.normalize("NFC").toLowerCase().includes(query),
  );
  const pending = files?.filter((file) => confirm?.includes(file.id)) ?? [];
  const count = pending.length;
  const total = pending.reduce(
    (bytes, file) => bytes + (file.status === "ready" ? file.size : 0),
    0,
  );
  const deleteLabel = `Delete ${count} ${count === 1 ? "file" : "files"} (${formatBytes(total)})`;

  async function mutate(path: string, method: string, data?: object) {
    const response = await api(path, {
      method,
      ...(data
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }
        : {}),
    });
    if (!response.ok) return (await response.json()) as Failure;
    await refresh();
  }

  const toggle = (id: string) =>
    setSelected((ids) =>
      ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id],
    );
  function askDelete(ids: string[]) {
    setMenu(undefined);
    setFailure(undefined);
    setConfirm(ids);
  }

  async function remove() {
    setBusy(true);
    try {
      const error = await mutate("/api/files/delete", "POST", {
        ids: pending.map((file) => file.id),
      });
      setFailure(error);
      if (!error) {
        setConfirm(undefined);
        setToast(count === 1 ? "File deleted" : `${count} files deleted`);
      }
    } catch {
      setFailure({ message: "Could not delete the files. Try again." });
    } finally {
      setBusy(false);
    }
  }

  async function pin(file: LibraryFile) {
    setMenu(undefined);
    try {
      const error = await mutate("/api/files/" + file.id, "PATCH", {
        pinned: !file.pinned,
      });
      if (error) setToast(error.message);
    } catch {
      setToast("Could not update the file. Try again.");
    }
  }

  async function copy(file: LibraryFile) {
    setMenu(undefined);
    try {
      if (!file.link?.url) return;
      await copyText(file.link.url);
      setToast("Link copied. Anyone with the link can download this file.");
    } catch {
      setToast(
        "Could not copy the link. Open Link settings to copy it manually.",
      );
    }
  }

  return (
    <Stack
      component="main"
      gap={2.5}
      sx={{
        maxWidth: 1056,
        mx: "auto",
        px: { xs: 2, sm: 4 },
        py: { xs: 2.5, sm: 4 },
      }}
    >
      <Typography component="h1" variant="h4">
        Files
      </Typography>
      {usage && <StorageMeter usage={usage} />}
      {loadingError && (
        <Alert
          severity="error"
          action={<Button onClick={() => void refresh()}>Retry</Button>}
        >
          Could not load your files.
        </Alert>
      )}
      <Stack
        direction={{ xs: "column", sm: "row" }}
        gap={1.5}
        alignItems={{ sm: "center" }}
        justifyContent="space-between"
      >
        <Stack
          direction="row"
          flexWrap="wrap"
          gap={0.75}
          aria-label="Filter by file kind"
        >
          {kinds.map(([value, name]) => (
            <Chip
              key={value}
              label={name}
              onClick={() => setKind(value)}
              aria-pressed={kind === value}
              color={kind === value ? "primary" : "default"}
              variant={kind === value ? "filled" : "outlined"}
            />
          ))}
        </Stack>
        <TextField
          size="small"
          placeholder="Search files"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          slotProps={{
            htmlInput: { "aria-label": "Search files" },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <Icon>search</Icon>
                </InputAdornment>
              ),
              sx: { borderRadius: 99 },
            },
          }}
          sx={{ width: { xs: "100%", sm: 252 } }}
        />
      </Stack>
      {selected.length > 0 && (
        <Stack direction="row" alignItems="center" gap={1}>
          <Typography variant="body2">{selected.length} selected</Typography>
          <Button size="small" onClick={() => setSelected([])}>
            Clear
          </Button>
          <Button
            size="small"
            color="error"
            onClick={() => askDelete(selected)}
          >
            Delete selected
          </Button>
        </Stack>
      )}
      {!files && !loadingError && <LinearProgress aria-label="Loading files" />}
      {shown?.length === 0 && (
        <Paper
          elevation={0}
          sx={{ p: 4, borderRadius: "24px", textAlign: "center" }}
        >
          <Stack alignItems="center" gap={1}>
            <Box color="primary.main" sx={{ "& span": { fontSize: 36 } }}>
              <Icon>folder_open</Icon>
            </Box>
            <Typography>
              {files?.length ? "No files match your search." : "No files yet."}
            </Typography>
            {!files?.length && (
              <Button component={Link} to="/">
                Go to Home to add a video
              </Button>
            )}
          </Stack>
        </Paper>
      )}
      {Boolean(shown?.length) && (
        <Paper
          component="ul"
          aria-label="Stored files"
          elevation={0}
          sx={{
            m: 0,
            p: 0,
            listStyle: "none",
            border: 1,
            borderColor: "divider",
            borderRadius: "24px",
          }}
        >
          {shown?.map((file) => {
            const openVideo = file.kind === "video" && file.status === "ready";
            const url = file.link?.url;
            const canDownload =
              url &&
              (file.link?.expiresAt == null || file.link.expiresAt > now);
            return (
              <Stack
                component="li"
                key={file.id}
                direction="row"
                alignItems="center"
                gap={{ xs: 0.5, sm: 1.5 }}
                sx={{
                  position: "relative",
                  py: 1.4,
                  pr: { xs: 1, sm: 2 },
                  pl: { xs: 0.5, sm: 1 },
                  "&:not(:last-child)": {
                    borderBottom: 1,
                    borderColor: "divider",
                  },
                }}
              >
                <Checkbox
                  size="small"
                  sx={{ zIndex: 1 }}
                  checked={selected.includes(file.id)}
                  onChange={() => toggle(file.id)}
                  slotProps={{ input: { "aria-label": "Select " + file.name } }}
                />
                <Box
                  aria-hidden
                  sx={{
                    display: { xs: "none", sm: "grid" },
                    placeItems: "center",
                    borderRadius: "12px",
                    width: 42,
                    height: 42,
                    bgcolor: "action.hover",
                    color: "primary.main",
                    flexShrink: 0,
                  }}
                >
                  <Icon>{icons[file.kind]}</Icon>
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  {openVideo ? (
                    <Typography
                      component={Link}
                      to={"/videos/" + file.id}
                      color="text.primary"
                      fontWeight={500}
                      sx={{
                        display: "block",
                        overflowWrap: "anywhere",
                        textDecoration: "none",
                        "&::after": {
                          content: '""',
                          position: "absolute",
                          inset: 0,
                        },
                        "&:hover": { textDecoration: "underline" },
                      }}
                    >
                      {file.name}
                    </Typography>
                  ) : (
                    <Typography
                      fontWeight={500}
                      sx={{ overflowWrap: "anywhere" }}
                    >
                      {file.name}
                    </Typography>
                  )}
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ overflowWrap: "anywhere" }}
                  >
                    {labels[file.kind]} · {formatBytes(file.size)} ·{" "}
                    {new Date(file.createdAt).toLocaleDateString("en", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </Typography>
                </Box>
                <Typography
                  variant="body2"
                  color={file.status === "missing" ? "error" : "text.secondary"}
                  sx={{ maxWidth: { xs: 65, sm: "none" }, textAlign: "right" }}
                >
                  {retention(file, now)}
                </Typography>
                {canDownload && (
                  <IconButton
                    component="a"
                    href={url}
                    aria-label={"Download " + file.name}
                    sx={{
                      zIndex: 1,
                      display: { xs: "none", sm: "inline-flex" },
                    }}
                  >
                    <Icon>download</Icon>
                  </IconButton>
                )}
                {file.status === "missing" ? (
                  <IconButton
                    aria-label={"Delete " + file.name}
                    onClick={() => askDelete([file.id])}
                  >
                    <Icon>delete</Icon>
                  </IconButton>
                ) : (
                  <IconButton
                    aria-label={"Actions for " + file.name}
                    aria-haspopup="menu"
                    sx={{ zIndex: 1 }}
                    onClick={(event) =>
                      setMenu({ id: file.id, anchor: event.currentTarget })
                    }
                  >
                    <Icon>more_vert</Icon>
                  </IconButton>
                )}
              </Stack>
            );
          })}
        </Paper>
      )}

      <Menu
        anchorEl={menu?.anchor}
        open={Boolean(menuFile)}
        onClose={() => setMenu(undefined)}
      >
        {menuFile && [
          <MenuItem
            key="download"
            component="a"
            disabled={
              !menuFile.link?.url ||
              (menuFile.link.expiresAt !== null &&
                menuFile.link.expiresAt <= now)
            }
            href={menuFile.link?.url ?? undefined}
            onClick={() => setMenu(undefined)}
          >
            Download
          </MenuItem>,
          <MenuItem
            key="copy"
            disabled={!menuFile.link?.url}
            onClick={() => void copy(menuFile)}
          >
            Copy link
          </MenuItem>,
          <MenuItem
            key="settings"
            onClick={() => {
              setSettings(menuFile.id);
              setMenu(undefined);
            }}
          >
            Link settings
          </MenuItem>,
          <MenuItem key="pin" onClick={() => void pin(menuFile)}>
            {menuFile.pinned ? "Unpin" : "Pin"}
          </MenuItem>,
          <MenuItem key="delete" onClick={() => askDelete([menuFile.id])}>
            Delete
          </MenuItem>,
        ]}
      </Menu>
      {settingsFile && (
        <LinkSettings
          key={settingsFile.id}
          file={settingsFile}
          onClose={() => setSettings(undefined)}
          mutate={mutate}
        />
      )}
      <Dialog
        open={Boolean(confirm)}
        onClose={() => {
          if (!busy) setConfirm(undefined);
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>Delete {count === 1 ? "file" : "files"}?</DialogTitle>
        <DialogContent>
          <Typography>
            Free {formatBytes(total)} of storage. Download links for these files
            will stop working.
          </Typography>
          {failure && (
            <Alert
              severity="error"
              sx={{ mt: 2 }}
              action={
                failure.jobId && (
                  <Button
                    component={Link}
                    to={"/jobs/" + encodeURIComponent(failure.jobId)}
                  >
                    View job
                  </Button>
                )
              }
            >
              {failure.message}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setConfirm(undefined)}>
            Cancel
          </Button>
          <Button
            color="error"
            loading={busy}
            disabled={!count}
            onClick={() => void remove()}
          >
            {deleteLabel}
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={Boolean(toast)}
        message={toast}
        autoHideDuration={5000}
        onClose={() => setToast("")}
      />
    </Stack>
  );
}
