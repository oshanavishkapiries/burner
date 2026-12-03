import { useEffect, useState, type ReactNode } from "react";
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  formatBytes,
  type LibraryFile,
  type MediaInfo,
  type VideoDetails,
} from "@barner/shared";
import type { Api } from "./FilesPage.js";

const damagedWarning =
  "The end of this file looks damaged or incomplete. A burn may stop early.";
const languages = new Intl.DisplayNames(["en"], {
  type: "language",
  fallback: "none",
});
const codecs: Record<string, string> = {
  h264: "H.264",
  hevc: "HEVC",
  mpeg2video: "MPEG-2",
  aac: "AAC",
  ac3: "AC-3",
  eac3: "E-AC-3",
  subrip: "SubRip (SRT)",
  hdmv_pgs_subtitle: "PGS",
  dvd_subtitle: "VobSub",
  dvb_subtitle: "DVB",
  mov_text: "MP4 timed text",
  webvtt: "WebVTT",
};
const containers: Record<string, string> = {
  "matroska,webm": "Matroska / WebM",
  "mov,mp4,m4a,3gp,3g2,mj2": "MP4 / QuickTime",
  mpegts: "MPEG transport stream",
  avi: "AVI",
};
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });

function duration(seconds: number) {
  const total = Math.round(seconds);
  if (!total) return number.format(seconds) + " s";
  const minutes = Math.floor(total / 60);
  const hours = Math.floor(minutes / 60);
  return hours
    ? `${hours} h ${minutes % 60} min ${total % 60} s`
    : minutes
      ? `${minutes} min ${total % 60} s`
      : `${total} s`;
}

function language(code: string | null) {
  if (!code) return "Unknown language";
  try {
    return languages.of(code) ?? code;
  } catch {
    return code;
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper
      component="section"
      aria-label={title}
      elevation={0}
      sx={{
        p: { xs: 2, sm: 2.5 },
        border: 1,
        borderColor: "divider",
        borderRadius: "24px",
      }}
    >
      <Typography component="h2" variant="h6" sx={{ mb: 0.75 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

function Source({ info }: { info: MediaInfo }) {
  const { video } = info;
  return (
    <Section title="Source">
      <Typography>
        {[
          `${video.width}×${video.height}`,
          codecs[video.codec] ?? video.codec,
          video.frameRate === null
            ? null
            : `${number.format(video.frameRate)} fps`,
          video.interlaced
            ? "Interlaced (will be deinterlaced)"
            : "Progressive",
        ]
          .filter(Boolean)
          .join(" · ")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
        {[
          containers[info.container] ?? info.container,
          video.bitDepth === null ? null : `${video.bitDepth}-bit`,
          video.hdr === "none" ? "SDR" : "HDR " + video.hdr,
          video.variableFrameRate ? "Variable frame rate" : "Fixed frame rate",
          video.rotation ? `Rotation ${video.rotation}°` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {[
          video.displayAspectRatio &&
            `${video.displayAspectRatio} display aspect ratio`,
          video.sampleAspectRatio &&
            (video.sampleAspectRatio === "1:1"
              ? "Square pixels"
              : `${video.sampleAspectRatio} pixel aspect ratio`),
          info.bitrate &&
            `${number.format(Math.round(info.bitrate / 1000))} kbps overall`,
          `${info.chapters} ${info.chapters === 1 ? "chapter" : "chapters"}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Typography>
    </Section>
  );
}

function Tracks({
  title,
  tracks,
}: {
  title: string;
  tracks: MediaInfo["audio"] | MediaInfo["subtitles"];
}) {
  return (
    <Section title={title}>
      {tracks.length ? (
        <Stack component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {tracks.map((track) => (
            <Stack
              key={track.index}
              component="li"
              direction="row"
              gap={1.5}
              justifyContent="space-between"
              flexWrap="wrap"
              alignItems="center"
              sx={{
                py: 0.9,
                borderTop: 1,
                borderColor: "divider",
                "&:first-of-type": { borderTop: 0 },
                "&:last-of-type": { pb: 0 },
              }}
            >
              <Stack sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <Typography>
                  {Array.from(new Set([language(track.language), track.title]))
                    .filter(Boolean)
                    .join(" · ")}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {[
                    codecs[track.codec] ?? track.codec.toUpperCase(),
                    "channels" in track && track.channels !== null
                      ? `${track.channels} ${track.channels === 1 ? "channel" : "channels"}`
                      : null,
                    "layout" in track ? track.layout : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Typography>
              </Stack>
              <Stack direction="row" gap={0.75} flexWrap="wrap">
                {"type" in track && (
                  <Chip
                    size="small"
                    variant="outlined"
                    label={
                      track.type === "text"
                        ? "Text"
                        : track.type === "bitmap"
                          ? "Image"
                          : "Unknown format"
                    }
                  />
                )}
                {track.default && <Chip size="small" label="Default" />}
                {"forced" in track && track.forced && (
                  <Chip size="small" label="Forced" />
                )}
              </Stack>
            </Stack>
          ))}
        </Stack>
      ) : (
        <Typography color="text.secondary">
          {title === "Audio tracks"
            ? "No audio tracks"
            : "No embedded subtitles"}
        </Typography>
      )}
    </Section>
  );
}

export function VideoPage({ api }: { api: Api }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [details, setDetails] = useState<VideoDetails | null>();
  const [subtitles, setSubtitles] = useState<LibraryFile[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  useEffect(() => {
    let current = 0;
    let active = true;
    setDetails(undefined);
    setSubtitles([]);
    setLoadError(false);
    setConfirm(false);
    setDeleteError("");
    const path = "/api/videos/" + encodeURIComponent(id ?? "");
    const events = new EventSource("/api/events");
    async function refresh() {
      const request = ++current;
      try {
        const response = await api(path);
        if (!response.ok && response.status !== 404) throw new Error();
        const result = response.ok
          ? ((await response.json()) as VideoDetails)
          : null;
        if (active && request === current) {
          setDetails(result);
          setLoadError(false);
        }
      } catch {
        if (active && request === current) setLoadError(true);
      }
    }
    async function refreshSubtitles() {
      try {
        const response = await api(path + "/subtitles");
        const files = response.ok
          ? ((await response.json()) as LibraryFile[])
          : [];
        if (active) setSubtitles(files);
      } catch {
        // The inventory remains available if associated subtitles cannot load.
      }
    }
    events.onopen = () => {
      void refresh();
    };
    events.addEventListener("job.finished", refresh);
    events.addEventListener("job.created", refresh);
    function fileChanged(event: MessageEvent<string>) {
      if ((JSON.parse(event.data) as { id?: string }).id === id) void refresh();
      else void refreshSubtitles();
    }
    for (const event of ["file.created", "file.updated", "file.deleted"])
      events.addEventListener(event, fileChanged);
    void refresh();
    void refreshSubtitles();
    return () => {
      active = false;
      events.close();
    };
  }, [api, id]);

  async function remove() {
    setBusy(true);
    setDeleteError("");
    try {
      const response = await api("/api/files/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      });
      if (!response.ok) {
        const result = (await response.json()) as { message?: string };
        throw new Error(result.message || "Could not delete the video.");
      }
      navigate("/files", { replace: true });
    } catch (error) {
      setDeleteError(
        error instanceof Error ? error.message : "Could not delete the video.",
      );
    } finally {
      setBusy(false);
    }
  }

  const file = details?.file;
  const info = details?.mediaInfo;
  return (
    <Stack
      component="main"
      gap={2}
      sx={{
        maxWidth: 1056,
        mx: "auto",
        px: { xs: 2, sm: 4 },
        py: { xs: 2.5, sm: 4 },
      }}
    >
      <Button component={Link} to="/files" sx={{ alignSelf: "start" }}>
        Back to Files
      </Button>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        gap={2}
        justifyContent="space-between"
        alignItems={{ xs: "start", sm: "center" }}
      >
        <Stack gap={0.5} sx={{ minWidth: 0 }}>
          <Typography
            component="h1"
            variant="h4"
            sx={{ overflowWrap: "anywhere" }}
          >
            {file?.name ??
              (loadError
                ? "Video"
                : details === null
                  ? "Video not found"
                  : "Loading video…")}
          </Typography>
          {file && (
            <Typography color="text.secondary">
              {[
                formatBytes(file.size),
                info && duration(info.duration),
                info && `${info.video.width}×${info.video.height}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Typography>
          )}
        </Stack>
        {file && (
          <Stack direction="row" gap={1} flexShrink={0}>
            {file.link?.url ? (
              <Button variant="contained" href={file.link.url}>
                Download
              </Button>
            ) : (
              <Button variant="contained" disabled>
                Download
              </Button>
            )}
            <Button
              variant="outlined"
              color="error"
              onClick={() => setConfirm(true)}
            >
              Delete
            </Button>
          </Stack>
        )}
      </Stack>
      {loadError && <Alert severity="error">Could not load the video.</Alert>}
      {file?.status === "missing" && (
        <Alert severity="warning">The source file is missing.</Alert>
      )}
      {file?.status === "ready" && details?.analysisState === "pending" && (
        <Section title="Analyzing video">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Checking the source and finding its tracks…
          </Typography>
          <LinearProgress aria-label="Analyzing video" />
        </Section>
      )}
      {details?.analysisState === "failed" && (
        <Alert severity="error">
          {details.analysisError ?? "Video analysis failed."}
        </Alert>
      )}
      {details?.analysisState === "cancelled" && (
        <Alert severity="info">
          Video analysis was cancelled. Retry it from Jobs.
        </Alert>
      )}
      {details?.damagedTail && (
        <Alert severity="warning">{damagedWarning}</Alert>
      )}
      {info && (
        <>
          <Source info={info} />
          <Tracks title="Audio tracks" tracks={info.audio} />
          <Tracks title="Subtitle tracks" tracks={info.subtitles} />
        </>
      )}
      {file && !!subtitles.length && (
        <Section title="Subtitles">
          {subtitles.map((subtitle) => (
            <Typography key={subtitle.id} sx={{ overflowWrap: "anywhere" }}>
              {subtitle.name}
            </Typography>
          ))}
        </Section>
      )}
      <Dialog
        open={confirm}
        onClose={() => {
          if (!busy) setConfirm(false);
        }}
        aria-labelledby="delete-video-title"
      >
        <DialogTitle id="delete-video-title">Delete video?</DialogTitle>
        <DialogContent>
          <Typography sx={{ overflowWrap: "anywhere" }}>
            {file?.name} · {formatBytes(file?.size ?? 0)}
          </Typography>
          {deleteError && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {deleteError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            disabled={busy}
            onClick={() => {
              setConfirm(false);
              setDeleteError("");
            }}
          >
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busy}
            onClick={() => void remove()}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
