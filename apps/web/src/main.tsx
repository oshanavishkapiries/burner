import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "@fontsource/noto-sans-sinhala/400.css";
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
import type { Health } from "@barner/shared";
import { barnerTheme } from "./theme/theme.js";

function Icon({ children }: { children: string }) {
  return (
    <span aria-hidden="true" className="material-symbols-rounded">
      {children}
    </span>
  );
}

function Logo({ large = false }: { large?: boolean }) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={large ? 1.5 : 1}
      color="primary.main"
    >
      <Box
        sx={{
          display: "flex",
          p: large ? 1.4 : 0.6,
          bgcolor: "primary.main",
          color: "primary.contrastText",
          borderRadius: large ? "18px" : "9px",
          "& span": { fontSize: large ? 32 : 20 },
        }}
      >
        <Icon>subtitles</Icon>
      </Box>
      <Typography
        component="span"
        sx={{
          fontSize: large ? 48 : 22,
          fontWeight: 700,
          letterSpacing: large ? "-2px" : "-0.5px",
        }}
      >
        Barner
      </Typography>
    </Stack>
  );
}

type Api = (path: string, init?: RequestInit) => Promise<Response>;
const destinations = [
  ["Home", "/"],
  ["Jobs", "/jobs"],
  ["Files", "/files"],
];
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
        signal: AbortSignal.timeout(4000),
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
  const nav = destinations.map(([name, to]) => (
    <Button
      key={to}
      component={Link}
      to={to}
      onClick={() => setDrawer(false)}
      aria-current={location.pathname === to ? "page" : undefined}
      variant={location.pathname === to ? "contained" : "text"}
      disableElevation
    >
      {name}
    </Button>
  ));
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
          sx={{ borderBottom: 1, borderColor: "divider" }}
        >
          <Toolbar sx={{ gap: 1.5 }}>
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
              sx={{ textDecoration: "none", mr: { sm: 3 } }}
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
              sx={{ p: 2, width: 240 }}
              gap={1}
            >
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
                  <Route index element={<Home />} />
                  <Route
                    path="jobs"
                    element={
                      <Empty
                        title="Jobs"
                        message="No jobs yet."
                        icon="pending_actions"
                      />
                    }
                  />
                  <Route
                    path="files"
                    element={
                      <Empty
                        title="Files"
                        message="No files yet."
                        icon="folder_open"
                      />
                    }
                  />
                  <Route
                    path="*"
                    element={
                      <Empty title="Page not found" icon="search_off">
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
          maxWidth: 420,
          bgcolor: "background.paper",
          borderRadius: "28px",
          p: { xs: 3, sm: 5 },
        }}
      >
        <Box sx={{ alignSelf: "center", mb: 2 }}>
          <Logo large />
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

function Home() {
  const [input, setInput] = useState("");
  return (
    <Stack
      component="main"
      alignItems="center"
      gap={3}
      sx={{ px: 2, pt: { xs: "16vh", sm: "21vh" } }}
    >
      <Logo large />
      <TextField
        placeholder="Drop a video, paste a link or a magnet"
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          setInput(
            event.dataTransfer.files[0]?.name ??
              event.dataTransfer.getData("text/plain"),
          );
        }}
        slotProps={{
          htmlInput: { "aria-label": "Video or link" },
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <Icon>add_link</Icon>
              </InputAdornment>
            ),
            sx: { borderRadius: 100 },
          },
        }}
        sx={{ width: "100%", maxWidth: 580 }}
      />
      <Stack direction="row" gap={1.5}>
        <Chip
          icon={<Icon>upload_file</Icon>}
          label="Upload file"
          variant="outlined"
        />
        <Chip
          icon={<Icon>description</Icon>}
          label="Torrent file"
          variant="outlined"
        />
      </Stack>
    </Stack>
  );
}

function Empty({
  title,
  message,
  icon,
  children,
}: {
  title: string;
  message?: string;
  icon: string;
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
          "& > span": { fontSize: 36, color: "primary.main" },
        }}
      >
        <Icon>{icon}</Icon>
        {message && <Typography color="text.secondary">{message}</Typography>}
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
