import { useEffect, useMemo, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import {
  defaultSubtitleStyle,
  subtitleStyleSchema,
  type SubtitleInfo,
  type SubtitleOption,
  type SubtitleRenderSpec,
} from "@burner/shared";
import type { Api } from "./FilesPage.js";

const styleKey = "burner.style.v1";
type Style = SubtitleRenderSpec["style"];
const encodings = [
  "UTF-8",
  "UTF-16 LE",
  "UTF-16 BE",
  "Windows-1252",
  "Windows-1250",
  "Windows-1251",
  "ISO-8859-1",
  "Shift_JIS",
  "GB18030",
  "Big5",
  "EUC-KR",
];
const sizes = [
  ["S", "Small"],
  ["M", "Medium"],
  ["L", "Large"],
  ["XL", "Extra large"],
  ["custom", "Custom"],
];
function initialStyle() {
  try {
    const saved = subtitleStyleSchema.safeParse(
      JSON.parse(localStorage.getItem(styleKey) ?? "null"),
    );
    if (saved.success) return saved.data;
  } catch {
    /* use the defaults */
  }
  return defaultSubtitleStyle;
}

function optionKey({ source }: SubtitleOption) {
  return source.type === "file"
    ? source.fileId
    : `stream-${source.streamIndex}`;
}

async function json<T>(response: Response): Promise<T> {
  const result = (await response.json()) as T & { message?: string };
  if (!response.ok)
    throw new Error(result.message ?? "Could not load subtitles");
  return result;
}

function time(ms: number) {
  const total = Math.floor(ms);
  const minutes = Math.floor(total / 60000);
  return `${minutes}:${String(Math.floor(total / 1000) % 60).padStart(2, "0")}.${String(total % 1000).padStart(3, "0")}`;
}

export function Subtitles({
  api,
  videoId,
  analyzed,
  onSettingsChange,
}: {
  api: Api;
  videoId: string;
  analyzed: boolean;
  onSettingsChange: (settings: SubtitleRenderSpec | undefined) => void;
}) {
  const [options, setOptions] = useState<SubtitleOption[]>([]);
  const [selected, setSelected] = useState("");
  const [details, setDetails] = useState<SubtitleInfo>();
  const [verifiedPath, setVerifiedPath] = useState("");
  const [encoding, setEncoding] = useState("");
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [families, setFamilies] = useState<string[]>([]);
  const [style, setStyle] = useState(initialStyle);
  const [shiftMs, setShift] = useState(0);
  const path = "/api/videos/" + encodeURIComponent(videoId) + "/subtitles";
  const option = options.find((item) => optionKey(item) === selected);
  const settings = useMemo<SubtitleRenderSpec | undefined>(
    () =>
      option && {
        source:
          option.source.type === "file" && encoding
            ? { ...option.source, encoding }
            : option.source,
        kind: option.kind,
        style,
        shiftMs,
      },
    [option, encoding, style, shiftMs],
  );
  const source = settings?.source;
  const image = settings?.kind === "image";
  const originalStyles = details?.format === "ASS" || details?.format === "SSA";
  const editable = !image && (!originalStyles || style.overrideAss);
  const subtitleStyle = settings?.style ?? style;
  const [shiftDraft, setShiftDraft] = useState<string>();

  useEffect(() => {
    let active = true;
    let version = 0;
    async function refresh() {
      const current = ++version;
      try {
        const data = await json<SubtitleOption[]>(await api(path));
        if (active && current === version) {
          setOptions(data);
          setListError("");
        }
      } catch {
        if (active && current === version)
          setListError("Could not load subtitle sources");
      }
    }
    const events = new EventSource("/api/events");
    events.addEventListener("open", refresh);
    events.addEventListener("file.created", refresh);
    events.addEventListener("file.deleted", refresh);
    events.addEventListener("file.updated", refresh);
    void refresh();
    return () => {
      active = false;
      events.close();
    };
  }, [api, path, analyzed]);

  const detailsPath =
    source?.type === "file"
      ? `/api/subtitles/${source.fileId}?${new URLSearchParams({ videoId, ...(source.encoding ? { encoding: source.encoding } : {}) })}`
      : source
        ? path + "/" + source.streamIndex
        : "";
  useEffect(() => {
    onSettingsChange(detailsPath === verifiedPath ? settings : undefined);
  }, [detailsPath, verifiedPath, settings, onSettingsChange]);

  useEffect(() => {
    if (!detailsPath) return;
    let active = true;
    void api(detailsPath, { signal: AbortSignal.timeout(65_000) })
      .then(json<SubtitleInfo>)
      .then((result) => {
        if (active) {
          setDetails(result);
          setVerifiedPath(detailsPath);
        }
      })
      .catch((failure: Error) => {
        if (active) {
          setDetails(undefined);
          setSelected("");
          setEncoding("");
          setError(failure.message);
        }
      });
    return () => {
      active = false;
    };
  }, [api, detailsPath, analyzed]);

  useEffect(() => {
    if (!advanced) return;
    let active = true;
    void api("/api/fonts")
      .then(json<{ families: string[] }>)
      .then((result) => {
        if (active) setFamilies(result.families);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, advanced]);

  function changeShift(value: string) {
    setShiftDraft(value);
    if (value === "") setShift(0);
    else if (/^-?\d+$/.test(value))
      setShift(Math.max(-600000, Math.min(600000, Number(value))));
  }

  function select(key: string) {
    if (key !== selected || encoding) setVerifiedPath("");
    setSelected(key);
    setEncoding("");
    setDetails(undefined);
    setError("");
  }

  async function upload(files: FileList | File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    setDrag(false);
    setError("");
    try {
      const body = new FormData();
      for (const file of Array.from(files)) body.append("files", file);
      const result = await json<{
        option: SubtitleOption;
        details: SubtitleInfo;
      }>(
        await api(path, {
          method: "POST",
          body,
          signal: AbortSignal.timeout(120_000),
        }),
      );
      const key = optionKey(result.option);
      setOptions((items) => [
        ...items.filter((item) => optionKey(item) !== key),
        result.option,
      ]);
      select(key);
      setDetails(result.details);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not upload subtitles",
      );
    } finally {
      setBusy(false);
    }
  }

  function change<K extends keyof Style>(field: K, value: Style[K]) {
    const next = { ...subtitleStyle, [field]: value };
    setStyle(next);
    try {
      localStorage.setItem(styleKey, JSON.stringify(next));
    } catch {
      /* storage disabled */
    }
  }
  function numeric(
    label: string,
    field: "outlineWidth" | "boxOpacity" | "marginPct",
    max: number,
  ) {
    return (
      <TextField
        label={label}
        type="number"
        value={style[field]}
        disabled={!editable || (field === "boxOpacity" && !style.box)}
        slotProps={{ htmlInput: { min: 0, max, step: 0.5 } }}
        onChange={(event) =>
          change(field, Math.max(0, Math.min(max, Number(event.target.value))))
        }
      />
    );
  }
  function toggle(
    label: string,
    field: "shadow" | "box" | "bold" | "overrideAss",
    disabled = !editable,
  ) {
    return (
      <FormControlLabel
        label={label}
        control={
          <Switch
            checked={style[field]}
            disabled={disabled}
            onChange={(_, checked) => change(field, checked)}
          />
        }
      />
    );
  }
  function color(label: string, field: "color" | "outlineColor") {
    return (
      <TextField
        label={label}
        type="color"
        value={style[field]}
        disabled={!editable}
        onChange={(event) => change(field, event.target.value)}
      />
    );
  }

  return (
    <Stack gap={1.5}>
      {(error || listError) && (
        <Alert severity="error">{error || listError}</Alert>
      )}
      <Box
        onDragOver={(event) => {
          event.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(event) => {
          event.preventDefault();
          void upload(event.dataTransfer.files);
        }}
        sx={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 1.25,
          border: 1,
          borderStyle: "dashed",
          borderColor: drag ? "primary.main" : "divider",
          borderRadius: "16px",
          p: 1.5,
          bgcolor: drag ? "action.hover" : undefined,
        }}
      >
        <Button component="label" variant="outlined" disabled={busy}>
          {busy ? "Uploading…" : "Choose subtitle files"}
          <input
            type="file"
            aria-label="Upload subtitle files"
            multiple
            accept=".srt,.vtt,.ass,.ssa,.sub,.idx,.sup,.sbv,.smi,.sami,.ttml,.dfxp,.xml"
            style={{
              position: "absolute",
              width: 1,
              height: 1,
              overflow: "hidden",
              clipPath: "inset(50%)",
            }}
            onChange={(event) => {
              if (event.target.files) void upload(event.target.files);
              event.target.value = "";
            }}
          />
        </Button>
        <Typography variant="body2" color="text.secondary">
          or drop files here
        </Typography>
      </Box>
      {!!options.length && (
        <RadioGroup
          aria-label="Subtitle source"
          value={option ? selected : ""}
          onChange={(_, value) => select(value)}
        >
          {options.map((item) => (
            <FormControlLabel
              key={optionKey(item)}
              value={optionKey(item)}
              control={<Radio />}
              sx={{ mx: 0, overflowWrap: "anywhere" }}
              label={
                <Stack>
                  <Typography>{item.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {item.origin === "embedded"
                      ? "Embedded track"
                      : item.origin === "companion"
                        ? "Companion file"
                        : "Uploaded file"}
                  </Typography>
                </Stack>
              }
            />
          ))}
        </RadioGroup>
      )}
      {image && (
        <Alert severity="info">
          Image subtitles{details ? ` · ${details.format}` : ""}
        </Alert>
      )}
      {details?.kind === "text" && (
        <Stack gap={1}>
          <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="center">
            <Typography variant="body2">
              {details.format} · {details.cueCount}{" "}
              {details.cueCount === 1 ? "cue" : "cues"}
            </Typography>
            {source?.type === "file" && (
              <TextField
                select
                size="small"
                label="Encoding"
                sx={{ minWidth: 155 }}
                value={encoding || details.encoding || ""}
                onChange={(event) => {
                  setError("");
                  setEncoding(event.target.value);
                }}
              >
                {[...new Set([details.encoding ?? "UTF-8", ...encodings])].map(
                  (item) => (
                    <MenuItem key={item} value={item}>
                      {item}
                    </MenuItem>
                  ),
                )}
              </TextField>
            )}
          </Stack>
          {!!details.skipped && (
            <Alert severity="warning">
              {details.skipped === 1
                ? "1 broken entry was skipped"
                : `${details.skipped} broken entries were skipped`}
            </Alert>
          )}
          {details.warnings.map((warning) => (
            <Alert key={warning} severity="warning">
              {warning}
            </Alert>
          ))}
          <Stack
            component="ul"
            gap={0.75}
            sx={{
              listStyle: "none",
              m: 0,
              p: 1.5,
              borderRadius: "12px",
              bgcolor: "action.hover",
            }}
          >
            {details.cues.map((cue, index) => (
              <li key={index}>
                <Typography variant="caption" color="text.secondary">
                  {time(cue.startMs)} – {time(cue.endMs)}
                </Typography>
                <Typography
                  sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                >
                  {cue.text}
                </Typography>
              </li>
            ))}
          </Stack>
        </Stack>
      )}
      <Accordion
        expanded={advanced}
        onChange={(_, value) => setAdvanced(value)}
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
          expandIcon={<span className="accordion-chevron" aria-hidden="true" />}
        >
          Advanced
        </AccordionSummary>
        <AccordionDetails>
          <Stack gap={2}>
            {image && (
              <Alert severity="info">
                Style can't be changed for image subtitles
              </Alert>
            )}
            {originalStyles &&
              toggle("Override file styles", "overrideAss", image)}
            <Box
              sx={{
                display: "grid",
                gap: 1.5,
                gridTemplateColumns: {
                  xs: "minmax(0, 1fr)",
                  sm: "repeat(3, minmax(0, 1fr))",
                },
              }}
            >
              <TextField
                select
                label="Font"
                value={style.font}
                disabled={!editable}
                onChange={(event) => change("font", event.target.value)}
              >
                {[
                  ...new Set([
                    style.font,
                    defaultSubtitleStyle.font,
                    ...families,
                  ]),
                ].map((font) => (
                  <MenuItem key={font} value={font}>
                    {font}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                label="Size"
                value={typeof style.size === "number" ? "custom" : style.size}
                disabled={!editable}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "custom") change("size", 5.5);
                  else if (
                    value === "S" ||
                    value === "M" ||
                    value === "L" ||
                    value === "XL"
                  )
                    change("size", value);
                }}
              >
                {sizes.map(([value, label]) => (
                  <MenuItem key={value} value={value}>
                    {label}
                  </MenuItem>
                ))}
              </TextField>
              {typeof style.size === "number" && (
                <TextField
                  label="Custom size (% of frame height)"
                  type="number"
                  value={style.size}
                  disabled={!editable}
                  slotProps={{ htmlInput: { min: 1, max: 25, step: 0.1 } }}
                  onChange={(event) =>
                    change(
                      "size",
                      Math.max(1, Math.min(25, Number(event.target.value))),
                    )
                  }
                />
              )}
              {color("Text colour", "color")}
              {color("Outline colour", "outlineColor")}
              {numeric("Outline width", "outlineWidth", 20)}
              <TextField
                select
                label="Position"
                value={style.position}
                disabled={!editable}
                onChange={(event) =>
                  change(
                    "position",
                    event.target.value === "top" ? "top" : "bottom",
                  )
                }
              >
                <MenuItem value="bottom">Bottom</MenuItem>
                <MenuItem value="top">Top</MenuItem>
              </TextField>
              {numeric("Vertical margin (%)", "marginPct", 40)}
              {numeric("Box opacity (%)", "boxOpacity", 100)}
            </Box>
            <Stack direction="row" flexWrap="wrap" gap={1}>
              {toggle("Shadow", "shadow")}
              {toggle("Background box", "box")}
              {toggle("Bold", "bold")}
            </Stack>
            <Stack direction="row" alignItems="center" gap={1}>
              <Button
                aria-label="Shift 100 ms earlier"
                onClick={() => setShift(Math.max(-600000, shiftMs - 100))}
              >
                −
              </Button>
              <TextField
                label="Timing shift (ms)"
                type="number"
                value={shiftDraft ?? settings?.shiftMs ?? shiftMs}
                slotProps={{
                  htmlInput: { min: -600000, max: 600000, step: 1 },
                }}
                onBlur={() => setShiftDraft(undefined)}
                onChange={(event) => changeShift(event.target.value)}
              />
              <Button
                aria-label="Shift 100 ms later"
                onClick={() => setShift(Math.min(600000, shiftMs + 100))}
              >
                +
              </Button>
            </Stack>
          </Stack>
        </AccordionDetails>
      </Accordion>
    </Stack>
  );
}
