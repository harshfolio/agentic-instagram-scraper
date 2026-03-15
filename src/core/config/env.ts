import "dotenv/config";

import { z } from "zod";

const envSchema = z.object({
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default("gpt-5-mini"),
  INSTAGRAM_COOKIE: z.string().optional(),
  X_IG_APP_ID: z.string().optional(),
  INSTAGRAM_HEADLESS: z.enum(["true", "false"]).optional(),
  INSTAGRAM_SCOUT_DB_PATH: z.string().optional(),
  DEFAULT_OWNER_HANDLE: z.string().optional(),
  DEFAULT_OWNER_LABEL: z.string().optional(),
  DEFAULT_SINCE_DATE: z.string().optional(),
  DEFAULT_FREEZE_DAYS: z.string().optional()
});

export type Env = z.infer<typeof envSchema>;

export function getEnv(): Env {
  return envSchema.parse(process.env);
}
