-- CreateEnum
CREATE TYPE "CallStatus" AS ENUM ('RECEIVED', 'QUEUED', 'RINGING', 'ASSIGNED', 'CONNECTED', 'COMPLETED', 'UNANSWERED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "AgentStatus" AS ENUM ('AVAILABLE', 'BUSY', 'OFFLINE');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'LOST', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "AgentStatus" NOT NULL DEFAULT 'OFFLINE',
    "status_since" TIMESTAMP(3) NOT NULL,
    "connected" BOOLEAN NOT NULL DEFAULT false,
    "disconnected_at" TIMESTAMP(3),
    "wrap_up_until" TIMESTAMP(3),
    "last_call_ended_at" TIMESTAMP(3),
    "verticals" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_campaigns" (
    "agent_id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,

    CONSTRAINT "agent_campaigns_pkey" PRIMARY KEY ("agent_id","campaign_id")
);

-- CreateTable
CREATE TABLE "calls" (
    "id" TEXT NOT NULL,
    "provider_call_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "from_number" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "vertical" TEXT NOT NULL,
    "status" "CallStatus" NOT NULL DEFAULT 'RECEIVED',
    "end_reason" TEXT,
    "provider_received_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3) NOT NULL,
    "deadline" TIMESTAMP(3) NOT NULL,
    "ring_started_at" TIMESTAMP(3),
    "assigned_at" TIMESTAMP(3),
    "connected_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "winner_agent_id" TEXT,

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_offers" (
    "call_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'PENDING',
    "offered_at" TIMESTAMP(3) NOT NULL,
    "delivered_at" TIMESTAMP(3),
    "responded_at" TIMESTAMP(3),
    "cancel_reason" TEXT,

    CONSTRAINT "call_offers_pkey" PRIMARY KEY ("call_id","agent_id")
);

-- CreateTable
CREATE TABLE "call_events" (
    "id" BIGSERIAL NOT NULL,
    "call_id" TEXT NOT NULL,
    "agent_id" TEXT,
    "type" TEXT NOT NULL,
    "data" JSONB,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "call_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_events" (
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "provider_call_id" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "provider_events_pkey" PRIMARY KEY ("provider","provider_event_id")
);

-- CreateIndex
CREATE INDEX "agents_status_connected_idx" ON "agents"("status", "connected");

-- CreateIndex
CREATE INDEX "agent_campaigns_campaign_id_idx" ON "agent_campaigns"("campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "calls_provider_call_id_key" ON "calls"("provider_call_id");

-- CreateIndex
CREATE INDEX "calls_status_deadline_idx" ON "calls"("status", "deadline");

-- CreateIndex
CREATE INDEX "calls_received_at_idx" ON "calls"("received_at");

-- CreateIndex
CREATE INDEX "call_offers_agent_id_status_idx" ON "call_offers"("agent_id", "status");

-- CreateIndex
CREATE INDEX "call_events_call_id_at_idx" ON "call_events"("call_id", "at");

-- CreateIndex
CREATE INDEX "call_events_type_at_idx" ON "call_events"("type", "at");

-- CreateIndex
CREATE INDEX "provider_events_received_at_idx" ON "provider_events"("received_at");

-- AddForeignKey
ALTER TABLE "agent_campaigns" ADD CONSTRAINT "agent_campaigns_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_campaigns" ADD CONSTRAINT "agent_campaigns_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_winner_agent_id_fkey" FOREIGN KEY ("winner_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_offers" ADD CONSTRAINT "call_offers_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_offers" ADD CONSTRAINT "call_offers_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_events" ADD CONSTRAINT "call_events_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Second barrier behind the row-locked transaction: at most one accepted offer per call,
-- and at most one live call per agent. Prisma cannot express partial indexes.
CREATE UNIQUE INDEX "call_offers_one_accepted_per_call" ON "call_offers"("call_id") WHERE "status" = 'ACCEPTED';
CREATE UNIQUE INDEX "calls_one_active_per_agent" ON "calls"("winner_agent_id") WHERE "status" IN ('ASSIGNED', 'CONNECTED');
-- An agent rings for one call at a time. Concurrent offers to the same agent from two
-- different calls collide here and the second insert is skipped (ON CONFLICT DO NOTHING).
CREATE UNIQUE INDEX "call_offers_one_pending_per_agent" ON "call_offers"("agent_id") WHERE "status" = 'PENDING';
