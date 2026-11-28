import 'dotenv/config';
import { z } from 'zod';

const ms = (fallback: number) => z.coerce.number().int().nonnegative().default(fallback);

const schema = z.object({
  DATABASE_URL: z.string().default('postgresql://ecomfy:ecomfy@localhost:5433/ecomfy?connection_limit=30'),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  CALL_ANSWER_TIMEOUT_MS: ms(30_000),
  WRAP_UP_MS: ms(5_000),
  RECONNECT_GRACE_MS: ms(10_000),
  RING_GROUP_SIZE: z.coerce.number().int().nonnegative().default(5),
  OFFER_ACK_TIMEOUT_MS: ms(5_000),
  SWEEP_INTERVAL_MS: ms(1_000),
  SIM_WEBHOOK_SECRET: z.string().min(16).default('change-me-simulated-provider-secret'),
  SIM_CONNECT_LATENCY_MIN_MS: ms(80),
  SIM_CONNECT_LATENCY_MAX_MS: ms(400),
});

export type Config = z.infer<typeof schema>;

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => schema.parse(env);
