import { useEffect, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  LinearProgress,
  Stack,
  Typography,
} from "@mui/material";
import {
  encodingCodecs,
  encodingCodecLabels,
  encodingSpeedLabels,
  formatBytes,
  type EncodingCodec,
  type EncodingSpeed,
  type Health,
  type StorageUsage,
} from "@burner/shared";
import type { Api } from "../files/FilesPage.js";

type SystemInfo = {
  tuning: {
    cpus: number;
    memoryBytes: number;
    burnConcurrency: number;
    threads: number;
    speeds: Record<EncodingCodec, EncodingSpeed>;
    concurrencyOverridden: boolean;
    speedOverridden: boolean;
    threadsOverridden: boolean;
  };
  benchmark: {
    status: "measuring" | "ready" | "failed" | "disabled";
    results: { codec: EncodingCodec; speed: EncodingSpeed; fps: number }[];
  };
  storage: StorageUsage & { totalBytes: number; freeBytes: number };
  health: Health;
};

function origin(overridden: boolean) {
  return overridden ? "(set in .env)" : "(auto)";
}

function SystemDetails({ data }: { data: SystemInfo }) {
  const { tuning, benchmark, storage, health } = data;
  return (
    <Box
      sx={{
        display: "grid",
        gap: 2,
        gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
      }}
    >
      <Stack gap={0.4}>
        <Typography component="h3" variant="subtitle2">
          Resources
        </Typography>
        <Typography variant="body2">
          CPUs: {tuning.cpus} · Memory: {formatBytes(tuning.memoryBytes)}
        </Typography>
        <Typography variant="body2">
          Storage: {formatBytes(storage.used)} used ·{" "}
          {formatBytes(storage.reserved)} reserved ·{" "}
          {formatBytes(storage.available)} available
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {formatBytes(storage.budget)} effective limit ·{" "}
          {formatBytes(storage.freeBytes)} free of{" "}
          {formatBytes(storage.totalBytes)} on disk
        </Typography>
      </Stack>
      <Stack gap={0.4}>
        <Typography component="h3" variant="subtitle2">
          Burn tuning
        </Typography>
        <Typography variant="body2">
          Parallel burns: {tuning.burnConcurrency}{" "}
          {origin(tuning.concurrencyOverridden)}
        </Typography>
        <Typography variant="body2">
          Threads per burn: {tuning.threads} {origin(tuning.threadsOverridden)}
        </Typography>
        {encodingCodecs.map((codec) => (
          <Typography key={codec} variant="body2">
            {encodingCodecLabels[codec]} encoder speed:{" "}
            {encodingSpeedLabels[tuning.speeds[codec]]}{" "}
            {origin(tuning.speedOverridden)}
          </Typography>
        ))}
      </Stack>
      <Stack gap={0.4} aria-live="polite">
        <Typography component="h3" variant="subtitle2">
          Benchmark
        </Typography>
        {benchmark.status === "measuring" && (
          <Typography variant="body2">Measuring server speed…</Typography>
        )}
        {benchmark.status === "failed" && (
          <Typography variant="body2" color="error">
            Could not measure server speed.
          </Typography>
        )}
        {benchmark.status === "disabled" && (
          <Typography variant="body2" color="text.secondary">
            Benchmark unavailable.
          </Typography>
        )}
        {benchmark.results.map(({ codec, speed, fps }) => (
          <Typography key={`${codec}-${speed}`} variant="body2">
            {encodingCodecLabels[codec]} · {encodingSpeedLabels[speed]} ·{" "}
            {new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(
              fps,
            )}{" "}
            fps
          </Typography>
        ))}
      </Stack>
      <Stack gap={0.4}>
        <Typography component="h3" variant="subtitle2">
          Health
        </Typography>
        <Typography
          variant="body2"
          color={health.sinhalaShaping ? "text.primary" : "error"}
        >
          Sinhala rendering:{" "}
          {health.sinhalaShaping ? "Self-check passed" : "Unavailable"}
        </Typography>
        {Object.entries(health.tools).map(([name, version]) => (
          <Typography
            key={name}
            variant="body2"
            sx={{ overflowWrap: "anywhere" }}
          >
            {name}: {version ?? "Unavailable"}
          </Typography>
        ))}
      </Stack>
    </Box>
  );
}

export function SystemPanel({ api }: { api: Api }) {
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState<SystemInfo>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await api("/api/system", { signal });
        if (!response.ok) throw new Error();
        const result = (await response.json()) as SystemInfo;
        if (
          !result.tuning ||
          !result.benchmark ||
          !result.storage ||
          !result.health
        )
          throw new Error();
        if (signal.aborted) return;
        setData(result);
        setError(false);
        timer = setTimeout(
          refresh,
          result.benchmark.status === "measuring" ? 1500 : 10_000,
        );
      } catch {
        if (signal.aborted) return;
        setError(true);
        timer = setTimeout(refresh, 3000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, expanded]);

  return (
    <Accordion
      component="section"
      aria-label="System"
      expanded={expanded}
      onChange={(_, open) => setExpanded(open)}
      elevation={0}
      disableGutters
      sx={{
        border: 1,
        borderColor: "divider",
        borderRadius: "20px !important",
        "&::before": { display: "none" },
      }}
    >
      <AccordionSummary
        id="system-title"
        aria-controls="system-contents"
        expandIcon={<span className="accordion-chevron" aria-hidden="true" />}
      >
        <Typography component="h2" variant="h6">
          System
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        {error && (
          <Alert severity="error" sx={{ mb: 1 }}>
            Could not load system information.
          </Alert>
        )}
        {!data && !error && (
          <LinearProgress aria-label="Loading system information" />
        )}
        {data && <SystemDetails data={data} />}
      </AccordionDetails>
    </Accordion>
  );
}
