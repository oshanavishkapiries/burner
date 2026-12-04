import { z } from "zod";

const positiveInteger = z
  .string()
  .regex(/^\d+$/, "must be an integer")
  .transform(Number)
  .pipe(z.number().int().positive());
const retention = z
  .string()
  .regex(/^\d+$/, "must be a nonnegative integer")
  .transform(Number)
  .pipe(z.number().int().nonnegative());
const units: Record<string, number> = {
  MB: 1024 ** 2,
  GB: 1024 ** 3,
  TB: 1024 ** 4,
};
export const envSchema = z.object({
  BURNER_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
  BURNER_PASSCODE: z.string().min(8, "must have at least 8 characters"),
  STORAGE_LIMIT: z
    .string()
    .trim()
    .regex(
      /^\d+(?:\.\d+)?\s*(MB|GB|TB)$/i,
      "must be a number followed by MB, GB or TB",
    )
    .transform((value) => {
      const [amount, unit] = value.toUpperCase().split(/(?=[MGT]B)/);
      return Math.floor(Number(amount) * units[unit]);
    })
    .pipe(
      z
        .number()
        .int()
        .min(10 * units.GB, "must be at least 10 GB"),
    ),
  PORT: positiveInteger.pipe(z.number().max(65535)).prefault("8080"),
  PUBLIC_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.url({ protocol: /^https?$/ }).optional(),
  ),
  SESSION_DAYS: positiveInteger.prefault("30"),
  RETENTION_DAYS: retention.prefault("7"),
  DEFAULT_PRESET: z.enum(["1080p", "720p", "480p"]).default("1080p"),
  DEFAULT_CODEC: z.enum(["h264", "h265"]).default("h264"),
  MAX_CONCURRENT_BURNS: z
    .union([z.literal("auto"), positiveInteger])
    .default("auto"),
  MAX_CONCURRENT_TRANSFERS: positiveInteger.prefault("3"),
  ENCODER_THREADS: z
    .union([z.literal("auto"), positiveInteger])
    .default("auto"),
  ENCODER_SPEED: z
    .enum(["auto", "fastest", "faster", "balanced", "quality"])
    .default("auto"),
  SLOW_JOB_HOURS: z
    .string()
    .regex(/^\d+(?:\.\d+)?$/, "must be a positive number")
    .transform(Number)
    .pipe(z.number().positive())
    .prefault("6"),
  ALLOW_PRIVATE_LINKS: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .prefault("false"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  TZ: z
    .string()
    .refine((value) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, "must be a valid time zone")
    .default("UTC"),
});

export type Config = Readonly<z.output<typeof envSchema>>;
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = envSchema.safeParse(env);
  if (result.success) return Object.freeze(result.data);
  const errors = result.error.issues.map((issue) => {
    const key = String(issue.path[0]);
    const value = env[key];
    if (value === undefined || value === "") return `${key} is required`;
    const received =
      key === "BURNER_PASSCODE"
        ? ""
        : ` (received ${JSON.stringify(value).replaceAll(env.BURNER_PASSCODE || "\0", "[redacted]")})`;
    return `${key} ${issue.message}${received}`;
  });
  throw new Error(`Configuration error: ${errors.join("\n")}`);
}
