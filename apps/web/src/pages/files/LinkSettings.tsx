import { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { LibraryFile } from "@burner/shared";

function localTime(time: number | null | undefined) {
  if (time == null) return "";
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

export function LinkSettings({
  file,
  onClose,
  mutate,
}: {
  file: LibraryFile;
  onClose: () => void;
  mutate: (
    path: string,
    method: string,
    data?: object,
  ) => Promise<{ message: string } | undefined>;
}) {
  const [expiry, setExpiry] = useState(localTime(file.link?.expiresAt));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const path = "/api/files/" + file.id + "/link";
  const expired =
    file.link?.expiresAt != null && file.link.expiresAt <= Date.now();

  async function change(method: string, suffix = "", data?: object) {
    setMessage("");
    setBusy(true);
    try {
      const error = await mutate(path + suffix, method, data);
      if (error) setMessage(error.message);
      else if (method === "DELETE") setExpiry("");
    } catch {
      setMessage("Could not update the link. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>Link settings</DialogTitle>
      <DialogContent>
        <Stack gap={2} sx={{ pt: 0.5 }}>
          <Typography fontWeight={500} sx={{ overflowWrap: "anywhere" }}>
            {file.name}
          </Typography>
          {file.link?.url ? (
            <>
              <TextField
                label="Download URL"
                value={file.link.url}
                size="small"
                slotProps={{ input: { readOnly: true } }}
              />
              <Typography variant="body2" color="text.secondary">
                Anyone with the link can download this file.
              </Typography>
              {expired && <Alert severity="info">This link has expired.</Alert>}
              <Stack
                component="form"
                direction={{ xs: "column", sm: "row" }}
                gap={1}
                onSubmit={(event) => {
                  event.preventDefault();
                  void change("PATCH", "", {
                    expiresAt: expiry ? new Date(expiry).getTime() : null,
                  });
                }}
              >
                <TextField
                  label="Expires at"
                  type="datetime-local"
                  value={expiry}
                  onChange={(event) => setExpiry(event.target.value)}
                  slotProps={{ inputLabel: { shrink: true } }}
                  size="small"
                  fullWidth
                />
                <Button type="submit" disabled={busy} sx={{ flexShrink: 0 }}>
                  Save expiry
                </Button>
              </Stack>
              <Button
                sx={{ alignSelf: "flex-start" }}
                disabled={busy || (!expiry && file.link.expiresAt === null)}
                onClick={() => {
                  setExpiry("");
                  void change("PATCH", "", { expiresAt: null });
                }}
              >
                Clear expiry
              </Button>
            </>
          ) : (
            <Typography color="text.secondary">
              This link has been revoked.
            </Typography>
          )}
          {message && <Alert severity="error">{message}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        <Button
          color="error"
          disabled={busy || !file.link}
          onClick={() => void change("DELETE")}
        >
          Revoke
        </Button>
        <Button
          disabled={busy}
          onClick={() => void change("POST", "/regenerate")}
        >
          Regenerate
        </Button>
        <Button variant="contained" disabled={busy} onClick={onClose}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
