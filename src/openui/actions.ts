import { defineAction, type ActionEvent, type ActionPlan } from "@openuidev/react-lang";
import { z } from "zod/v4";
import type { ControlLevel } from "../protocol/types";
import { useFleetStore } from "../store/fleetStore";

/**
 * Helper to fire a library-defined custom action through @openuidev/react-lang's
 * useTriggerAction() using the v1.3.0 custom_action ActionPlan step format.
 */
export function buildCustomActionPlan(
  name: string,
  params: Record<string, unknown>,
): ActionPlan {
  return {
    steps: [{ type: "custom_action", name, params }],
  } as unknown as ActionPlan;
}

export const SetControlAction = defineAction({
  name: "SetControl",
  description: "Update an account's 5-level assistant_control gate (off/read/confirm/follow/auto)",
  params: z.object({
    accountId: z.string(),
    control: z.enum(["off", "read", "confirm", "follow", "auto"]),
  }),
});

export const RefreshQuotaAction = defineAction({
  name: "RefreshQuota",
  description: "Trigger club.accounts.sync to refresh quota buckets for an account",
  params: z.object({
    accountId: z.string(),
  }),
});

export const ResolveCardAction = defineAction({
  name: "ResolveCard",
  description: "Resolve a PendingAction card via club.actions.resolve with TOCTOU fingerprint",
  params: z.object({
    sessionKey: z.string(),
    decision: z.string(),
    cardFingerprint: z.string(),
  }),
});

export const ReplyOptionAction = defineAction({
  name: "ReplyOption",
  description: "Send an A/B/C option or text instruction to a session via agentsrc.send",
  params: z.object({
    sessionKey: z.string(),
    text: z.string(),
  }),
});

export const GrantFollowAction = defineAction({
  name: "GrantFollow",
  description: "Grant a FollowLease (session continuation lease) via club.leases.grant",
  params: z.object({
    sessionKey: z.string(),
    ttl: z.number().optional(),
    maxTurns: z.number().optional(),
    allowBackground: z.boolean().optional(),
  }),
});

export const RevokeLeaseAction = defineAction({
  name: "RevokeLease",
  description: "Revoke one or all FollowLeases via club.leases.revoke",
  params: z.object({
    leaseId: z.string().optional(),
    sessionKey: z.string().optional(),
    accountId: z.string().optional(),
  }),
});

export const DispatchAction = defineAction({
  name: "Dispatch",
  description: "Dispatch a task to one or more eligible accounts via club.sessions.start",
  params: z.object({
    targets: z.array(
      z.object({
        accountId: z.string(),
        model: z.string().optional(),
      }),
    ),
    text: z.string(),
  }),
});

export const AdoptAction = defineAction({
  name: "Adopt",
  description: "Adopt winning agent verdict, send next instruction, and mark others read",
  params: z.object({
    winnerSessionKey: z.string(),
    otherSessionKeys: z.array(z.string()),
    nextInstruction: z.string(),
  }),
});

export const AskAllAction = defineAction({
  name: "AskAll",
  description: "Broadcast a follow-up question to all sessions in the VerdictMatrix",
  params: z.object({
    sessionKeys: z.array(z.string()),
    question: z.string(),
  }),
});

export const PauseAction = defineAction({
  name: "Pause",
  description: "Pause or resume an account via club.accounts.update",
  params: z.object({
    accountId: z.string(),
    paused: z.boolean(),
  }),
});

export const SwitchModelAction = defineAction({
  name: "SwitchModel",
  description: "Switch an account's default model via club.accounts.models + update",
  params: z.object({
    accountId: z.string(),
    model: z.string(),
  }),
});

export const RerouteAction = defineAction({
  name: "Reroute",
  description: "Open a new handoff session on a backup account via club.sessions.start",
  params: z.object({
    fromAccountId: z.string(),
    toAccountId: z.string(),
    handoffSummary: z.string(),
  }),
});

export const MarkReadAction = defineAction({
  name: "MarkRead",
  description: "Mark a session read via agentsrc.mark_read",
  params: z.object({
    sessionKey: z.string(),
  }),
});

export const FLEET_ACTIONS = [
  SetControlAction,
  RefreshQuotaAction,
  ResolveCardAction,
  ReplyOptionAction,
  GrantFollowAction,
  RevokeLeaseAction,
  DispatchAction,
  AdoptAction,
  AskAllAction,
  PauseAction,
  SwitchModelAction,
  RerouteAction,
  MarkReadAction,
];

/**
 * Central security gate: write RPCs are ONLY invoked in response to explicit
 * user-triggered OpenUI ActionEvents.
 */
export async function handleFleetOpenUIAction(event: ActionEvent): Promise<void> {
  const store = useFleetStore.getState();
  const params = event.params ?? {};

  switch (event.type) {
    case "SetControl":
      await store.updateAccountControl(
        String(params.accountId),
        String(params.control) as ControlLevel,
      );
      return;
    case "RefreshQuota":
      await store.syncAccountQuota(String(params.accountId));
      return;
    case "ResolveCard":
      await store.resolveAction(
        String(params.sessionKey),
        String(params.decision),
        String(params.cardFingerprint || ""),
      );
      return;
    case "ReplyOption":
      await store.replyToSession(String(params.sessionKey), String(params.text));
      return;
    case "GrantFollow":
      await store.grantFollowLease(String(params.sessionKey), {
        ttl: typeof params.ttl === "number" ? params.ttl : 360,
        maxTurns: typeof params.maxTurns === "number" ? params.maxTurns : 10,
        allowBackground:
          typeof params.allowBackground === "boolean" ? params.allowBackground : true,
      });
      return;
    case "RevokeLease":
      await store.revokeLease({
        leaseId: params.leaseId ? String(params.leaseId) : undefined,
        sessionKey: params.sessionKey ? String(params.sessionKey) : undefined,
        accountId: params.accountId ? String(params.accountId) : undefined,
      });
      return;
    case "Dispatch":
      await store.dispatchTask(
        (params.targets as Array<{ accountId: string; model?: string }>) ?? [],
        String(params.text || ""),
      );
      return;
    case "Adopt":
      await store.adoptVerdict(
        String(params.winnerSessionKey),
        (params.otherSessionKeys as string[]) ?? [],
        String(params.nextInstruction || "Proceed with implementation."),
      );
      return;
    case "AskAll":
      await store.askAllSessions(
        (params.sessionKeys as string[]) ?? [],
        String(params.question || ""),
      );
      return;
    case "Pause":
      await store.toggleAccountPause(String(params.accountId), Boolean(params.paused));
      return;
    case "SwitchModel":
      await store.switchAccountModel(String(params.accountId), String(params.model));
      return;
    case "Reroute":
      await store.rerouteAccount(
        String(params.fromAccountId),
        String(params.toAccountId),
        String(params.handoffSummary || ""),
      );
      return;
    case "MarkRead":
      await store.markSessionRead(String(params.sessionKey));
      return;
    default:
      return;
  }
}
