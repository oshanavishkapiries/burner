import { useEffect, useState } from "react";
import { Button, Paper, Stack, Typography } from "@mui/material";
import { Link, useParams } from "react-router-dom";
import { formatBytes, type LibraryFile } from "@barner/shared";
import type { Api } from "./FilesPage.js";

export function VideoPage({ api }: { api: Api }) {
  const { id } = useParams();
  const [file, setFile] = useState<LibraryFile | null>();
  const [subtitles, setSubtitles] = useState<LibraryFile[]>([]);
  useEffect(() => {
    let active = true;
    setFile(undefined);
    setSubtitles([]);
    void api("/api/videos/" + encodeURIComponent(id ?? "") + "/subtitles")
      .then(async (response) => {
        if (response.ok && active) setSubtitles(await response.json() as LibraryFile[]);
      })
      .catch(() => undefined);
    void api("/api/files/" + encodeURIComponent(id ?? ""))
      .then(async (response) => {
        const result = response.ok
          ? ((await response.json()) as LibraryFile)
          : null;
        if (active) setFile(result?.kind === "video" ? result : null);
      })
      .catch(() => {
        if (active) setFile(null);
      });
    return () => {
      active = false;
    };
  }, [api, id]);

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
      <Button component={Link} to="/files" sx={{ alignSelf: "start" }}>
        Back to Files
      </Button>
      <Typography component="h1" variant="h4" sx={{ overflowWrap: "anywhere" }}>
        {file === undefined
          ? "Loading video…"
          : (file?.name ?? "Video not found")}
      </Typography>
      {file && (
        <Paper
          component="section"
          elevation={0}
          sx={{
            p: 2.5,
            border: 1,
            borderColor: "divider",
            borderRadius: "24px",
          }}
        >
          <Typography component="h2" variant="h6">
            Source file
          </Typography>
          <Typography color="text.secondary">
            {file.status === "missing" ? "Missing" : formatBytes(file.size)}
          </Typography>
        </Paper>
      )}
      {file && !!subtitles.length && (
        <Paper
          component="section"
          elevation={0}
          sx={{ p: 2.5, border: 1, borderColor: "divider", borderRadius: "24px" }}
        >
          <Typography component="h2" variant="h6">Subtitles</Typography>
          {subtitles.map((subtitle) => (
            <Typography key={subtitle.id} sx={{ overflowWrap: "anywhere" }}>{subtitle.name}</Typography>
          ))}
        </Paper>
      )}
    </Stack>
  );
}
