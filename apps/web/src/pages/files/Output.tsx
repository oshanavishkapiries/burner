import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { Link } from "react-router-dom";
import {
  encodingCodecs,
  encodingCodecLabels,
  encodingPresetLabels,
  encodingSpeeds,
  encodingSpeedLabels,
  formatBytes,
  jobEvents,
  libraryEvents,
  type AudioChoice,
  type EncodingCodec,
  type EncodingPreset,
  type EncodingSpeed,
  type MediaInfo,
  type SubtitleRenderSpec,
} from "@barner/shared";
import { copyText } from "../../clipboard.js";
import type { Api } from "./FilesPage.js";
import { PreviewDialog } from "./PreviewDialog.js";
import { Section } from "./VideoSection.js";
import {
  downloadUrl,
  encodingJson,
  errorMessage,
  type EncodingDetails,
  type EncodingRequest,
  type Estimate,
  type Estimates,
} from "./encodingApi.js";

function estimateTime(seconds: number, long = false) {
  const total = Math.max(1, Math.ceil(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const remainder = total % 60;
  const unit = (value: number, short: string, word: string) =>
    long ? `${value} ${word}${value === 1 ? "" : "s"}` : `${value} ${short}`;
  if (hours)
    return [unit(hours, "h", "hour"), minutes && unit(minutes, "min", "minute")]
      .filter(Boolean)
      .join(" ");
  if (minutes) return unit(minutes, "min", "minute");
  return unit(remainder, "s", "second");
}

function EstimateLines({
  estimates,
  measuring,
}: {
  estimates: Estimate[];
  measuring: boolean;
}) {
  return estimates.map(({ preset, bytes, seconds, available }) => (
    <Typography key={preset} variant="body2">
      {encodingPresetLabels[preset]} · ≈ {formatBytes(bytes)}
      {seconds !== null
        ? ` · ≈ ${estimateTime(seconds)} on this server`
        : !measuring && " · Time estimate unavailable"}
      {" · "}
      {available ? "Space available now" : "Needs more free space"}
    </Typography>
  ));
}

function longest(estimates: Estimate[]) {
  return Math.max(0, ...estimates.map(({ seconds }) => seconds ?? 0));
}

function Outputs({
  details,
  onCopy,
}: {
  details: EncodingDetails;
  onCopy: (url: string) => void;
}) {
  return (
    <Section title="Outputs">
      <Stack gap={1.5}>
        {!details.outputs.length && !details.burns.length && (
          <Typography color="text.secondary">No outputs yet.</Typography>
        )}
        {details.outputs.map(({ file, preset, codec }) => {
          const url = downloadUrl(file);
          return (
            <Stack
              key={file.id}
              direction="row"
              gap={1}
              flexWrap="wrap"
              alignItems="center"
              justifyContent="space-between"
            >
              <Stack sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <Typography>{file.name}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {encodingPresetLabels[preset]} · {encodingCodecLabels[codec]}{" "}
                  · {formatBytes(file.size)}
                  {file.status === "missing" && " · Missing"}
                </Typography>
              </Stack>
              <Stack direction="row" gap={0.5}>
                {url ? (
                  <Button href={url}>Download</Button>
                ) : (
                  <Button disabled>Download</Button>
                )}
                {url && <Button onClick={() => onCopy(url)}>Copy link</Button>}
              </Stack>
            </Stack>
          );
        })}
        {details.burns.map((burn) => (
          <Stack key={burn.id} gap={0.5}>
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
              <Typography
                component={Link}
                to={`/jobs/${burn.id}`}
                sx={{ color: "text.primary", fontWeight: 700 }}
              >
                {encodingPresetLabels[burn.preset]} ·{" "}
                {encodingCodecLabels[burn.codec]}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                ≈ {formatBytes(burn.bytes)}
              </Typography>
              <Chip
                size="small"
                label={burn.state[0]!.toUpperCase() + burn.state.slice(1)}
              />
            </Stack>
            {burn.state === "running" && (
              <>
                <Typography variant="body2" color="text.secondary">
                  {[
                    burn.phase,
                    `${Math.floor(burn.progress)}%`,
                    burn.speed,
                    burn.etaSeconds == null
                      ? null
                      : `${estimateTime(burn.etaSeconds)} remaining`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Typography>
                <LinearProgress
                  variant="determinate"
                  value={burn.progress}
                  aria-label={`Burn progress for ${encodingPresetLabels[burn.preset]}`}
                />
              </>
            )}
            {burn.waitReason && (
              <Typography variant="body2" color="text.secondary">
                {burn.waitReason}
              </Typography>
            )}
          </Stack>
        ))}
      </Stack>
    </Section>
  );
}

export function Output({
  api,
  videoId,
  info,
  subtitle,
}: {
  api: Api;
  videoId: string;
  info: MediaInfo;
  subtitle?: SubtitleRenderSpec;
}) {
  const path = "/api/videos/" + encodeURIComponent(videoId);
  const [details, setDetails] = useState<EncodingDetails>();
  const [loadError, setLoadError] = useState("");
  const [presets, setPresets] = useState<EncodingPreset[]>();
  const [codec, setCodec] = useState<EncodingCodec>();
  const [audio, setAudio] = useState<AudioChoice>("default");
  const [speed, setSpeed] = useState<EncodingSpeed>();
  const [estimate, setEstimate] = useState<{
    request: EncodingRequest;
    result: Estimates;
  }>();
  const [estimateError, setEstimateError] = useState("");
  const [estimateRetry, setEstimateRetry] = useState(0);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<{
    request: EncodingRequest;
    result: Estimates;
  }>();
  const [preview, setPreview] = useState<EncodingRequest>();
  const refreshId = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++refreshId.current;
    try {
      const result = await encodingJson<EncodingDetails>(
        api,
        path + "/encoding",
      );
      if (current === refreshId.current) {
        setDetails(result);
        setLoadError("");
      }
    } catch (error) {
      if (current === refreshId.current) setLoadError(errorMessage(error));
    }
  }, [api, path]);

  useEffect(() => {
    const source = new EventSource("/api/events");
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      timer ??= setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 120);
    }
    source.addEventListener("open", schedule);
    for (const event of [...jobEvents, ...libraryEvents])
      source.addEventListener(event, schedule);
    void refresh();
    return () => {
      source.close();
      clearTimeout(timer);
      refreshId.current++;
    };
  }, [refresh]);

  const defaultPreset = details?.defaultPreset;
  const selectedCodec = codec ?? details?.defaultCodec;
  const selectedSpeed =
    speed ?? (selectedCodec && details?.speeds[selectedCodec]);
  const request = useMemo<EncodingRequest | undefined>(() => {
    if (!defaultPreset || !selectedCodec || !selectedSpeed) return;
    return {
      presets: presets ?? [defaultPreset],
      codec: selectedCodec,
      audio,
      speed: selectedSpeed,
      subtitle,
    };
  }, [audio, defaultPreset, presets, selectedCodec, selectedSpeed, subtitle]);

  useEffect(() => {
    const settings = request;
    if (!settings) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await encodingJson<Estimates>(
          api,
          path + "/estimates",
          settings,
          AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        );
        if (controller.signal.aborted) return;
        setEstimate({ request: settings, result });
        setEstimateError("");
        // Storage availability and benchmark results can change while the page is open.
        timer = setTimeout(load, result.measuring ? 1500 : 10_000);
      } catch (error) {
        if (controller.signal.aborted) return;
        setEstimate(undefined);
        setEstimateError(errorMessage(error));
      }
    };
    setEstimateError("");
    timer = setTimeout(load, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, estimateRetry, path, request]);

  async function submit(settings: EncodingRequest, confirmed = false) {
    setPending(true);
    setSubmitError("");
    try {
      const { ids } = await encodingJson<{ ids: string[] }>(
        api,
        path + "/burns",
        { ...settings, confirmed },
        AbortSignal.timeout(65_000),
      );
      setConfirmation(undefined);
      setNotice(
        ids.length === 1 ? "Burn queued" : `${ids.length} burns queued`,
      );
      await refresh();
    } catch (error) {
      setConfirmation(undefined);
      setSubmitError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  function startBurn() {
    if (
      !request?.subtitle ||
      !details ||
      estimate?.request !== request ||
      estimate.result.measuring
    )
      return;
    if (longest(estimate.result.estimates) > details.slowJobHours * 3600)
      setConfirmation(estimate);
    else void submit(request);
  }

  async function copy(url: string) {
    try {
      await copyText(url);
      setNotice("Link copied. Anyone with the link can download this file.");
    } catch {
      setNotice("Could not access the clipboard.");
    }
  }

  const result = estimate?.request === request ? estimate?.result : undefined;
  const faster = confirmation?.result.faster;
  const fasterSpeed = confirmation?.result.fasterSpeed;
  const audioDefault =
    info.audio.find((track) => track.default) ?? info.audio[0];
  const audioName = (track: MediaInfo["audio"][number]) =>
    [track.title, track.language?.toUpperCase()].filter(Boolean).join(" · ") ||
    `Track ${info.audio.indexOf(track) + 1}`;

  return (
    <>
      <Section title="Output">
        <Stack gap={1.75}>
          {loadError && (
            <Alert
              severity="error"
              action={<Button onClick={() => void refresh()}>Retry</Button>}
            >
              {loadError}
            </Alert>
          )}
          {!details && !loadError && (
            <LinearProgress aria-label="Loading encoding options" />
          )}
          {details && request && (
            <>
              <Stack gap={1} role="group" aria-labelledby="quality-presets">
                <Typography id="quality-presets" variant="subtitle2">
                  Quality presets
                </Typography>
                <Stack direction="row" gap={1} flexWrap="wrap">
                  {details.presets.map((preset) => {
                    const chosen = request.presets.includes(preset);
                    return (
                      <Chip
                        key={preset}
                        component="button"
                        type="button"
                        label={encodingPresetLabels[preset]}
                        aria-pressed={chosen}
                        aria-disabled={chosen && request.presets.length === 1}
                        variant={chosen ? "filled" : "outlined"}
                        color={chosen ? "primary" : "default"}
                        onClick={() => {
                          if (chosen && request.presets.length === 1) return;
                          setPresets(
                            chosen
                              ? request.presets.filter(
                                  (item) => item !== preset,
                                )
                              : [...request.presets, preset],
                          );
                        }}
                      />
                    );
                  })}
                </Stack>
              </Stack>
              <Stack direction="row" gap={2} flexWrap="wrap" alignItems="end">
                <Stack gap={1}>
                  <Typography id="output-codec" variant="subtitle2">
                    Codec
                  </Typography>
                  <ToggleButtonGroup
                    aria-labelledby="output-codec"
                    exclusive
                    size="small"
                    color="primary"
                    value={request.codec}
                    onChange={(_, value: EncodingCodec | null) => {
                      if (value) setCodec(value);
                    }}
                  >
                    {encodingCodecs.map((item) => (
                      <ToggleButton key={item} value={item}>
                        {encodingCodecLabels[item]}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                </Stack>
                {audioDefault ? (
                  <TextField
                    size="small"
                    label="Audio"
                    select
                    value={request.audio}
                    sx={{ minWidth: 216, maxWidth: "100%" }}
                    onChange={(event) => {
                      const value = event.target.value;
                      setAudio(
                        value === "default" || value === "all"
                          ? value
                          : Number(value),
                      );
                    }}
                  >
                    <MenuItem value="default">
                      Default · {audioName(audioDefault)}
                    </MenuItem>
                    {info.audio.map((track) => (
                      <MenuItem key={track.index} value={track.index}>
                        {audioName(track)}
                      </MenuItem>
                    ))}
                    <MenuItem value="all">Keep all audio tracks</MenuItem>
                  </TextField>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No audio tracks
                  </Typography>
                )}
              </Stack>
              <Accordion
                disableGutters
                elevation={0}
                sx={{
                  border: 1,
                  borderColor: "divider",
                  borderRadius: "16px !important",
                  "&::before": { display: "none" },
                }}
              >
                <AccordionSummary
                  expandIcon={
                    <span className="accordion-chevron" aria-hidden="true" />
                  }
                >
                  Advanced
                </AccordionSummary>
                <AccordionDetails>
                  <TextField
                    select
                    size="small"
                    label="Encoder speed"
                    value={speed ?? "default"}
                    sx={{ minWidth: 216, maxWidth: "100%" }}
                    onChange={(event) => {
                      const value = event.target.value as
                        EncodingSpeed | "default";
                      setSpeed(value === "default" ? undefined : value);
                    }}
                  >
                    <MenuItem value="default">
                      Default ·{" "}
                      {encodingSpeedLabels[details.speeds[request.codec]]}
                    </MenuItem>
                    {encodingSpeeds.map((item) => (
                      <MenuItem key={item} value={item}>
                        {encodingSpeedLabels[item]}
                      </MenuItem>
                    ))}
                  </TextField>
                </AccordionDetails>
              </Accordion>
              <Stack gap={0.5} aria-live="polite">
                {estimateError ? (
                  <Alert
                    severity="error"
                    action={
                      <Button
                        onClick={() => setEstimateRetry((retry) => retry + 1)}
                      >
                        Retry
                      </Button>
                    }
                  >
                    {estimateError}
                  </Alert>
                ) : result ? (
                  <>
                    {result.measuring && (
                      <Typography variant="body2" color="text.secondary">
                        Measuring server speed…
                      </Typography>
                    )}
                    <EstimateLines
                      estimates={result.estimates}
                      measuring={result.measuring}
                    />
                  </>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    Calculating estimates…
                  </Typography>
                )}
              </Stack>
              {submitError && <Alert severity="error">{submitError}</Alert>}
              <Stack
                direction="row"
                alignItems="center"
                gap={1}
                flexWrap="wrap"
              >
                <Button
                  variant="outlined"
                  disabled={!subtitle || pending}
                  onClick={() => setPreview(request)}
                >
                  Preview
                </Button>
                <Button
                  variant="contained"
                  disabled={!subtitle || pending || !result || result.measuring}
                  onClick={startBurn}
                >
                  Burn
                </Button>
                {!subtitle && (
                  <Typography variant="body2" color="text.secondary">
                    Choose subtitles first
                  </Typography>
                )}
              </Stack>
            </>
          )}
        </Stack>
      </Section>
      {details && (
        <Outputs details={details} onCopy={(url) => void copy(url)} />
      )}
      <Dialog
        open={Boolean(confirmation)}
        onClose={() => {
          if (!pending) setConfirmation(undefined);
        }}
        fullWidth
        maxWidth="xs"
        aria-labelledby="slow-burn-title"
      >
        <DialogTitle id="slow-burn-title">Start a long burn?</DialogTitle>
        <DialogContent>
          {confirmation && (
            <Stack gap={1}>
              <Typography>
                About{" "}
                {estimateTime(longest(confirmation.result.estimates), true)} on
                this server
              </Typography>
              {faster && fasterSpeed && (
                <Typography color="text.secondary">
                  {encodingSpeedLabels[fasterSpeed]} · About{" "}
                  {estimateTime(longest(faster), true)} on this server
                </Typography>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: "wrap" }}>
          <Button disabled={pending} onClick={() => setConfirmation(undefined)}>
            Cancel
          </Button>
          {faster && fasterSpeed && (
            <Button
              disabled={pending}
              onClick={() => {
                if (confirmation) {
                  setSpeed(fasterSpeed);
                  void submit(
                    { ...confirmation.request, speed: fasterSpeed },
                    true,
                  );
                }
              }}
            >
              Use a faster setting
            </Button>
          )}
          <Button
            variant="contained"
            disabled={pending}
            onClick={() => {
              if (confirmation) void submit(confirmation.request, true);
            }}
          >
            Start anyway
          </Button>
        </DialogActions>
      </Dialog>
      {preview && (
        <PreviewDialog
          api={api}
          path={path}
          request={preview}
          duration={info.duration}
          onClose={() => setPreview(undefined)}
        />
      )}
      <Snackbar
        open={Boolean(notice)}
        message={notice}
        autoHideDuration={4500}
        onClose={() => setNotice("")}
      />
    </>
  );
}
