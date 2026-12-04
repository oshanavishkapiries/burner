import { useEffect, useState } from "react";
import {
  Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Stack, Typography,
} from "@mui/material";
import { formatBytes, type JobSummary } from "@burner/shared";
import type { Api } from "../files/FilesPage.js";

type Selection = {
  files: { index: number; path: string; size: number; selected: boolean }[];
  available: number;
};

export function TorrentSelection({ api }: { api: Api }) {
  const [dialog, setDialog] = useState<(Selection & { id: string })>();
  const [dismissed, setDismissed] = useState<string>();
  const [chosen, setChosen] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = dialog?.id;
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = id ? undefined : await api("/api/jobs?section=active");
        const jobs = response?.ok ? await response.json() as JobSummary[] : [];
        const candidates = id ? [id] : jobs
          .filter((job) => job.phase === "Choose files to download" && job.id !== dismissed)
          .map((job) => job.id);
        for (const candidate of candidates) {
          const result = await api(`/api/ingest/torrent/${candidate}/selection`);
          if (result.status !== 200) continue;
          const selection = await result.json() as Selection;
          if (stopped) return;
          setDialog({ ...selection, id: candidate });
          if (!id) {
            setChosen(selection.files.filter((file) => file.selected).map((file) => file.index));
            setError("");
          }
          return;
        }
        if (id && !stopped) setDialog(undefined);
      } catch {
        // A temporary connection failure leaves the user's selection intact.
      } finally {
        if (!stopped) timer = setTimeout(() => void refresh(), 1000);
      }
    }
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [api, id, dismissed]);

  const selectedSize = dialog?.files.reduce((total, file) =>
    total + (chosen.includes(file.index) ? file.size : 0), 0) ?? 0;
  const tooLarge = dialog !== undefined && selectedSize > dialog.available;
  function close() {
    setDismissed(dialog?.id);
    setDialog(undefined);
  }
  async function download() {
    if (!id || !chosen.length || tooLarge) return;
    setBusy(true);
    setError("");
    try {
      const result = await api(`/api/ingest/torrent/${id}/selection`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ indices: chosen }),
      });
      if (!result.ok) throw new Error((await result.json() as { message?: string }).message);
      close();
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Could not start the download");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {dismissed && !dialog && (
        <Button onClick={() => setDismissed(undefined)}>Choose torrent files</Button>
      )}
      <Dialog fullWidth maxWidth="sm" open={Boolean(dialog)} onClose={close} aria-labelledby="torrent-selection-title">
        <DialogTitle id="torrent-selection-title">Choose torrent files</DialogTitle>
        <DialogContent dividers>
          <Stack gap={0.5}>
            {dialog?.files.map((file) => (
              <FormControlLabel
                key={file.index}
                control={<Checkbox checked={chosen.includes(file.index)} onChange={(_, checked) =>
                  setChosen((current) => checked ? [...current, file.index] : current.filter((index) => index !== file.index))} />}
                label={<Stack><Typography sx={{ overflowWrap: "anywhere" }}>{file.path}</Typography>
                  <Typography variant="caption" color="text.secondary">{formatBytes(file.size)}</Typography></Stack>}
              />
            ))}
          </Stack>
        </DialogContent>
        <Stack gap={0.5} sx={{ px: 3, pt: 2 }}>
          <Typography>
            Selected {formatBytes(selectedSize)} · {formatBytes(dialog?.available ?? 0)} available
          </Typography>
          {(tooLarge || error) && <Alert severity="error">{tooLarge ? "Not enough storage" : error}</Alert>}
        </Stack>
        <DialogActions>
          <Button onClick={close}>Close</Button>
          <Button loading={busy} disabled={tooLarge || !chosen.length} onClick={() => void download()} variant="contained">Download</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
