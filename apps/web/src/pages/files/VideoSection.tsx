import type { ReactNode } from "react";
import { Paper, Typography } from "@mui/material";

export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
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
