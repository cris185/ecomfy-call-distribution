import { z } from 'zod';
import { VERTICALS } from './domain';

const id = z.string().min(1).max(64);

export const createAgentInput = z.object({
  name: z.string().trim().min(1).max(80),
  campaignIds: z.array(id).max(50).default([]),
  verticals: z.array(z.enum(VERTICALS)).max(VERTICALS.length).default([]),
});
export type CreateAgentInput = z.infer<typeof createAgentInput>;

/** BUSY is set by calls only; an agent or admin chooses between these two. */
export const updateAgentInput = z.object({
  status: z.enum(['AVAILABLE', 'OFFLINE']).optional(),
  campaignIds: z.array(id).max(50).optional(),
  verticals: z.array(z.enum(VERTICALS)).max(VERTICALS.length).optional(),
});
export type UpdateAgentInput = z.infer<typeof updateAgentInput>;

export const agentActionInput = z.object({ agentId: id });
export type AgentActionInput = z.infer<typeof agentActionInput>;

export const simulateCallInput = z.object({
  campaignId: id,
  vertical: z.enum(VERTICALS),
  fromNumber: z
    .string()
    .regex(/^\+1[2-9]\d{9}$/)
    .optional(),
  /** Deliver the same webhook twice, to show it is processed once. */
  duplicate: z.boolean().default(false),
});
export type SimulateCallInput = z.infer<typeof simulateCallInput>;

export const simulateHangupInput = z.object({ callId: id });
export type SimulateHangupInput = z.infer<typeof simulateHangupInput>;
