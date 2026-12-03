import { z } from "zod";

export const loginSchema = z.object({
  email: z.string(),
  passcode: z.string(),
});
export interface Health {
  status: "ok" | "degraded";
  sinhalaShaping: boolean;
  tools: Record<string, string | null>;
}
