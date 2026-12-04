import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Slider,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { JobSummary } from "@burner/shared";
import type { Api } from "./FilesPage.js";
import {
  downloadUrl,
  encodingJson,
  errorMessage,
  type EncodingDetails,
  type EncodingRequest,
  type PreviewResult,
} from "./encodingApi.js";

function formatStart(seconds: number) {
  const total = Math.floor(seconds);
  const hhmmss = [
    Math.floor(total / 3600),
    Math.floor(total / 60) % 60,
    total % 60,
  ]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  const millis = Math.min(999, Math.round((seconds % 1) * 1000));
  return millis
    ? `${hhmmss}.${String(millis).padStart(3, "0").replace(/0+$/, "")}`
    : hhmmss;
}

function readStart(value: string) {
  const input = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(input)) return Number(input);
  const match = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(input);
  return match
    ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
    : NaN;
}

export function PreviewDialog({
  api,
  path,
  request,
  duration,
  onClose,
}: {
  api: Api;
  path: string;
  request: EncodingRequest;
  duration: number;
  onClose: () => void;
}) {
  const [start, setStart] = useState("");
  const [render, setRender] = useState<{ start?: number }>({});
  const [job, setJob] = useState<JobSummary>();
  const [result, setResult] = useState<PreviewResult>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const parsed = readStart(start);
  const valid = Number.isFinite(parsed) && parsed >= 0 && parsed < duration;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    setPending(true);
    setResult(undefined);
    setJob(undefined);
    setError("");

    function fail(error: unknown) {
      if (signal.aborted) return;
      setError(errorMessage(error));
      setPending(false);
    }

    async function check(id: string) {
      try {
        const status = await encodingJson<JobSummary>(
          api,
          `/api/jobs/${id}`,
          undefined,
          signal,
        );
        if (signal.aborted) return;
        setJob(status);
        if (status.state === "failed" || status.state === "cancelled") {
          fail(new Error(status.errorSummary ?? "The preview was cancelled."));
          return;
        }
        if (status.state === "completed") {
          const { preview } = await encodingJson<EncodingDetails>(
            api,
            path + "/encoding",
            undefined,
            signal,
          );
          if (signal.aborted) return;
          if (!preview || !status.outputFileIds.includes(preview.file.id))
            throw new Error("This preview is no longer available.");
          setResult(preview);
          setPending(false);
          return;
        }
        failures = 0;
        timer = setTimeout(() => void check(id), 750);
      } catch (error) {
        if (signal.aborted) return;
        if (++failures < 3) timer = setTimeout(() => void check(id), 1000);
        else fail(error);
      }
    }

    async function begin() {
      try {
        let seconds = render.start;
        if (seconds === undefined) {
          const initial = await encodingJson<{ start: number }>(
            api,
            path + "/preview/start",
            { subtitle: request.subtitle },
            signal,
          );
          if (signal.aborted) return;
          seconds = initial.start;
          setStart(formatStart(seconds));
        }
        const { id } = await encodingJson<{ id: string }>(
          api,
          path + "/preview",
          {
            ...request,
            presets: request.presets.slice(0, 1),
            start: seconds,
          },
          signal,
        );
        if (!signal.aborted) await check(id);
      } catch (error) {
        fail(error);
      }
    }

    timer = setTimeout(() => void begin(), 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, path, render, request]);

  const url = result && downloadUrl(result.file);
  const invalid = Boolean(start && !valid);
  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="md"
      aria-labelledby="burn-preview-title"
    >
      <DialogTitle id="burn-preview-title">Preview</DialogTitle>
      <DialogContent>
        <Stack gap={2} sx={{ pt: 1 }}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            gap={{ xs: 2, sm: 3 }}
            alignItems={{ sm: "center" }}
          >
            <TextField
              label="Start time"
              size="small"
              value={start}
              placeholder="00:00:00"
              helperText={
                invalid
                  ? "Enter a time before the end of the video."
                  : "HH:MM:SS"
              }
              error={invalid}
              onChange={(event) => setStart(event.target.value)}
              sx={{ flexShrink: 0 }}
            />
            <Slider
              aria-label="Preview start time"
              valueLabelDisplay="auto"
              valueLabelFormat={formatStart}
              getAriaValueText={formatStart}
              min={0}
              max={Math.max(0, duration - 0.001)}
              step={0.001}
              value={valid ? parsed : 0}
              onChange={(_, value) => {
                if (typeof value === "number") setStart(formatStart(value));
              }}
              sx={{ pb: { sm: 2.5 } }}
            />
          </Stack>
          {pending && (
            <Stack gap={1}>
              <Typography variant="body2" color="text.secondary">
                {job?.state === "queued"
                  ? "Preview queued…"
                  : (job?.waitReason ?? "Rendering preview…")}
              </Typography>
              <LinearProgress
                variant={
                  job?.state === "running" ? "determinate" : "indeterminate"
                }
                value={job?.progress}
                aria-label="Rendering preview"
              />
            </Stack>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          {result?.noCues && (
            <Alert severity="info">
              No subtitles in this part — try another start time
            </Alert>
          )}
          {url && (
            <Box
              component="video"
              aria-label="Subtitle preview"
              src={url}
              controls
              autoPlay
              muted
              playsInline
              sx={{
                display: "block",
                width: "100%",
                maxHeight: "50vh",
                bgcolor: "common.black",
                borderRadius: "12px",
              }}
            />
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        <Button onClick={onClose}>Close</Button>
        {url && <Button href={url}>Download</Button>}
        <Button
          variant="contained"
          disabled={pending || !valid}
          onClick={() => setRender({ start: parsed })}
        >
          Render preview
        </Button>
      </DialogActions>
    </Dialog>
  );
}
