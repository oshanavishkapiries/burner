import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "@fontsource/noto-sans-sinhala/400.css";
import "@fontsource-variable/google-sans-flex";
import "./theme/icons.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Alert,
  AppBar,
  Box,
  Button,
  Chip,
  CssBaseline,
  Drawer,
  IconButton,
  InputAdornment,
  LinearProgress,
  Menu,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  ThemeProvider,
  Toolbar,
  Typography,
  useMediaQuery,
} from "@mui/material";
import type { Health, JobSummary } from "@barner/shared";
import { FilesPage, type Api } from "./pages/files/FilesPage.js";
import { JobsPage, RecentJobs } from "./pages/jobs/JobsPage.js";
import { TorrentSelection } from "./pages/ingest/TorrentSelection.js";
import { uploadFile } from "./pages/ingest/uploads.js";
import { VideoPage } from "./pages/files/VideoPage.js";
import { barnerTheme } from "./theme/theme.js";
import { Logo } from "./brand/Logo.js";
import { NotFoundIllustration, SignInIllustration } from "./brand/Illustrations.js";

function Icon({ children, filled }: { children: string; filled?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="material-symbols-rounded"
      style={filled ? { fontVariationSettings: '"FILL" 1' } : undefined}
    >
      {children}
    </span>
  );
}

const destinations = [
  ["Home", "/", "home"],
  ["Jobs", "/jobs", "pending_actions"],
  ["Files", "/files", "folder"],
];
function VideoReadyNotice({ api }: { api: Api }) {
  const [queue, setQueue] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let active = true;
    const source = new EventSource("/api/events");
    source.addEventListener("job.finished", async (event: MessageEvent<string>) => {
      const { id } = JSON.parse(event.data) as { id?: string };
      if (!id) return;
      try {
        const response = await api("/api/jobs/" + encodeURIComponent(id));
        if (!response.ok || !active) return;
        const job = await response.json() as JobSummary;
        const videoId = job.videoFileId;
        if (active && job.kind === "analyse" && job.state === "completed" && videoId)
          setQueue((items) => [...items, { id: videoId, name: job.title }]);
      } catch {
        // A missed notification does not affect the video or its job history.
      }
    });
    return () => {
      active = false;
      source.close();
    };
  }, [api]);
  const next = queue[0];
  const dismiss = () => setQueue((items) => items.slice(1));
  return next && (
    <Snackbar
      key={next.id}
      open
      message={next.name + " is ready"}
      autoHideDuration={9000}
      anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      onClose={(_event, reason) => { if (reason !== "clickaway") dismiss(); }}
      action={<Button component={Link} to={"/videos/" + next.id} color="inherit"
        onClick={dismiss}>Open</Button>}
    />
  );
}

function App() {
  const dark = useMediaQuery("(prefers-color-scheme: dark)", { noSsr: true });
  const theme = useMemo(() => barnerTheme(dark), [dark]);
  const [authenticated, setAuthenticated] = useState<boolean>();
  const [health, setHealth] = useState<Health>();
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [drawer, setDrawer] = useState(false);
  const [account, setAccount] = useState<HTMLElement | null>(null);
  const outage = useRef<ReturnType<typeof setTimeout> | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const api = useCallback<Api>(async (path, init) => {
    try {
      const response = await fetch(path, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(4000),
      });
      if (outage.current) clearTimeout(outage.current);
      outage.current = null;
      setOffline(false);
      if (response.status === 401 && path !== "/api/auth/login")
        setAuthenticated(false);
      return response;
    } catch (error) {
      outage.current ??= setTimeout(() => setOffline(true), 5000);
      throw error;
    }
  }, []);
  const sessionKnown = authenticated !== undefined;
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const response = await api("/api/health");
        if (response.ok && active) setHealth((await response.json()) as Health);
        if (!sessionKnown && active) {
          const session = await api("/api/auth/session");
          if (session.ok && active) setAuthenticated(true);
        }
      } catch {
        /* The network banner tracks retry state. */
      }
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, sessionKnown]);
  const nav = destinations.map(([name, to, icon]) => {
    const active =
      to === "/" ? location.pathname === "/" : location.pathname.startsWith(to);
    return (
      <Button
        key={to}
        component={Link}
        to={to}
        onClick={() => setDrawer(false)}
        aria-current={active ? "page" : undefined}
        startIcon={<Icon filled={active}>{icon}</Icon>}
        sx={{
          px: 2,
          minHeight: 40,
          justifyContent: { xs: "flex-start", sm: "center" },
          color: active ? "secondary.contrastText" : "text.secondary",
          bgcolor: active ? "secondary.main" : "transparent",
          "&:hover": { bgcolor: active ? "secondary.main" : "action.hover" },
          "& .MuiButton-startIcon span": { fontSize: 20 },
        }}
      >
        {name}
      </Button>
    );
  });
  const logout = async () => {
    setAccount(null);
    try {
      const response = await api("/api/auth/logout", { method: "POST" });
      if (!response.ok && response.status !== 401) throw new Error();
      setAuthenticated(false);
      navigate("/login", { replace: true });
    } catch {
      setError("Could not sign out. Try again.");
    }
  };
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {authenticated && location.pathname !== "/login" && (
        <AppBar
          position="static"
          color="transparent"
          elevation={0}
        >
          <Toolbar sx={{ gap: 1.5, minHeight: { xs: 64, sm: 68 } }}>
            <IconButton
              aria-label="Open navigation"
              onClick={() => setDrawer(true)}
              sx={{ display: { sm: "none" } }}
            >
              <Icon>menu</Icon>
            </IconButton>
            <Box
              component={Link}
              to="/"
              sx={{ textDecoration: "none", mr: { sm: 4 }, borderRadius: 2 }}
            >
              <Logo />
            </Box>
            <Stack
              component="nav"
              direction="row"
              gap={1}
              aria-label="Main navigation"
              sx={{ display: { xs: "none", sm: "flex" } }}
            >
              {nav}
            </Stack>
            <Box sx={{ flex: 1 }} />
            <IconButton
              aria-label="Account"
              onClick={(event) => setAccount(event.currentTarget)}
            >
              <Icon>account_circle</Icon>
            </IconButton>
            <Menu
              anchorEl={account}
              open={Boolean(account)}
              onClose={() => setAccount(null)}
            >
              <MenuItem
                onClick={() => {
                  void logout();
                }}
              >
                Log out
              </MenuItem>
            </Menu>
          </Toolbar>
          <Drawer
            open={drawer}
            onClose={() => setDrawer(false)}
            sx={{ display: { sm: "none" } }}
          >
            <Stack
              component="nav"
              aria-label="Main navigation"
              sx={{ p: 2, width: 280 }}
              gap={0.5}
            >
              <Box sx={{ px: 1, pb: 2 }}>
                <Logo />
              </Box>
              {nav}
            </Stack>
          </Drawer>
        </AppBar>
      )}
      {offline && (
        <Alert severity="warning">Can't reach the server — retrying…</Alert>
      )}
      {health?.sinhalaShaping === false && (
        <Alert severity="warning">
          Sinhala shaping is unavailable. Burn and preview are unavailable.
        </Alert>
      )}
      {authenticated === undefined ? (
        <LinearProgress aria-label="Loading Barner" />
      ) : (
        <Routes>
          <Route
            path="/login"
            element={
              authenticated ? (
                <Navigate to={location.state?.from ?? "/"} replace />
              ) : (
                <Login
                  api={api}
                  onLogin={setAuthenticated}
                  onError={setError}
                />
              )
            }
          />
          <Route
            path="*"
            element={
              authenticated ? (
                <Routes>
                  <Route index element={<Home api={api} />} />
                  <Route path="jobs/:id?" element={<JobsPage api={api} />} />
                  <Route path="files" element={<FilesPage api={api} />} />
                  <Route path="videos/:id" element={<VideoPage api={api} />} />
                  <Route
                    path="*"
                    element={
                      <Empty title="Page not found">
                        <Button component={Link} to="/">
                          Go to Home
                        </Button>
                      </Empty>
                    }
                  />
                </Routes>
              ) : (
                <Navigate
                  to="/login"
                  state={{
                    from: location.pathname + location.search + location.hash,
                  }}
                  replace
                />
              )
            }
          />
        </Routes>
      )}
      {authenticated && <VideoReadyNotice api={api} />}
      <Snackbar
        open={Boolean(error)}
        message={error}
        autoHideDuration={5000}
        onClose={() => setError("")}
      />
    </ThemeProvider>
  );
}

function Login({
  api,
  onLogin,
  onError,
}: {
  api: Api;
  onLogin: (value: boolean) => void;
  onError: (message: string) => void;
}) {
  const [show, setShow] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [until, setUntil] = useState(0);
  const [time, setTime] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((until - time) / 60_000));
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => setTime(Date.now()), 250);
    return () => clearInterval(timer);
  }, [until]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    setMessage("");
    try {
      const response = await api("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (response.ok) {
        onLogin(true);
      } else if (response.status === 429) {
        const result = (await response.json()) as { retryAfter: number };
        const now = Date.now();
        setTime(now);
        setUntil(now + result.retryAfter * 1000);
      } else if (response.status === 401)
        setMessage("Incorrect e-mail or passcode");
      else throw new Error();
    } catch {
      onError("Could not sign in. Try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <Box
      component="main"
      sx={{ minHeight: "85svh", display: "grid", placeItems: "center", p: 2 }}
    >
      <Stack
        component="form"
        onSubmit={submit}
        gap={2.25}
        sx={{
          width: "100%",
          maxWidth: 448,
          bgcolor: "background.paper",
          borderRadius: "28px",
          p: { xs: 3, sm: 5 },
        }}
      >
        <Box sx={{ alignSelf: "center" }}>
          <Logo />
        </Box>
        <Box sx={{ alignSelf: "center" }}>
          <SignInIllustration height={132} />
        </Box>
        <Box sx={{ textAlign: "center", mb: 1 }}>
          <Typography component="h1" variant="h5">
            Sign in
          </Typography>
          <Typography variant="body2" color="text.secondary">
            to continue to Barner
          </Typography>
        </Box>
        <TextField
          name="email"
          label="E-mail"
          type="email"
          autoComplete="username"
          required
        />
        <TextField
          name="passcode"
          label="Passcode"
          type={show ? "text" : "password"}
          autoComplete="current-password"
          required
          slotProps={{
            htmlInput: { "aria-label": "Passcode" },
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    aria-label={show ? "Hide passcode" : "Show passcode"}
                    onClick={() => setShow(!show)}
                  >
                    <Icon>{show ? "visibility_off" : "visibility"}</Icon>
                  </IconButton>
                </InputAdornment>
              ),
            },
          }}
        />
        {remaining > 0 ? (
          <Alert severity="error">
            Too many attempts. Try again in {remaining}{" "}
            {remaining === 1 ? "minute" : "minutes"}.
          </Alert>
        ) : (
          message && <Alert severity="error">{message}</Alert>
        )}
        <Button
          type="submit"
          variant="contained"
          loading={pending}
          disabled={remaining > 0}
          sx={{ minHeight: 46 }}
        >
          Sign in
        </Button>
      </Stack>
    </Box>
  );
}

function Home({ api }: { api: Api }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const uploadPicker = useRef<HTMLInputElement>(null);
  const torrentPicker = useRef<HTMLInputElement>(null);
  async function ingest(path: string, payload: object) {
    setError("");
    try {
      const response = await api(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error((await response.json() as { message?: string }).message);
      setInput("");
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Could not start the transfer");
    }
  }
  async function torrent(file: File) {
    if (file.size > 1_000_000) {
      setError("Torrent files must be 1 MB or smaller");
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const encoded = String(reader.result).split(",")[1];
      if (encoded) void ingest("/api/ingest/torrent", { name: file.name, torrent: encoded });
    });
    reader.addEventListener("error", () => setError("Could not read the torrent file"));
    reader.readAsDataURL(file);
  }
  function files(items: FileList, torrentOnly = false) {
    setError("");
    for (const file of Array.from(items)) {
      if (torrentOnly || /\.torrent$/i.test(file.name)) void torrent(file);
      else void uploadFile(file, setError);
    }
  }
  function submit(value: string) {
    value = value.trim();
    if (/^magnet:\?/i.test(value)) void ingest("/api/ingest/torrent", { magnet: value });
    else if (/^https?:\/\//i.test(value)) void ingest("/api/ingest/link", { url: value });
    else setError("Paste a video link, a magnet link, or drop a file");
  }
  return (
    <Stack
      component="main"
      alignItems="center"
      gap={3}
      sx={{ px: 2, pt: { xs: "8vh", sm: "13vh" }, pb: 4 }}
    >
      <Logo large />
      <TextField
        placeholder="Drop a video, paste a link or a magnet"
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") submit(input);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (event.dataTransfer.files.length) files(event.dataTransfer.files);
          else setInput(event.dataTransfer.getData("text/plain"));
        }}
        slotProps={{
          htmlInput: { "aria-label": "Video or link" },
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <Icon>add_link</Icon>
              </InputAdornment>
            ),
            sx: (theme) => ({
              borderRadius: 100,
              minHeight: 56,
              bgcolor: "background.paper",
              "& fieldset": { border: 0 },
              "&:hover": { bgcolor: theme.palette.tones.containerHigh },
              "&.Mui-focused": {
                bgcolor: theme.palette.background.default,
                boxShadow: "0 1px 6px rgba(32,33,36,.28)",
              },
            }),
          },
        }}
        sx={{ width: "100%", maxWidth: 640 }}
      />
      <Stack direction="row" gap={1.5}>
        <Chip
          icon={<Icon>upload_file</Icon>}
          label="Upload file"
          onClick={() => uploadPicker.current?.click()}
          variant="outlined"
        />
        <Chip
          icon={<Icon>description</Icon>}
          label="Torrent file"
          onClick={() => torrentPicker.current?.click()}
          variant="outlined"
        />
      </Stack>
      <input hidden ref={uploadPicker} type="file" multiple aria-label="Choose upload files" onChange={(event) => {
        if (event.target.files) files(event.target.files);
        event.target.value = "";
      }} />
      <input hidden ref={torrentPicker} type="file" accept=".torrent" aria-label="Choose torrent file" onChange={(event) => {
        if (event.target.files) files(event.target.files, true);
        event.target.value = "";
      }} />
      {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
      <TorrentSelection api={api} />
      <RecentJobs api={api} />
    </Stack>
  );
}

function Empty({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <Stack
      component="main"
      gap={2}
      sx={{ maxWidth: 920, mx: "auto", p: { xs: 2, sm: 4 } }}
    >
      <Typography component="h1" variant="h4">
        {title}
      </Typography>
      <Stack
        alignItems="center"
        gap={2}
        sx={{
          bgcolor: "background.paper",
          borderRadius: "28px",
          p: 5,
        }}
      >
        <NotFoundIllustration />
        <Typography color="text.secondary">
          The page you're looking for doesn't exist.
        </Typography>
        {children}
      </Stack>
    </Stack>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
