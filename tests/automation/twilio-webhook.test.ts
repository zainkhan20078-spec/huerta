import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleTwilioMessage } from "@/lib/bot/twilio-webhook";
import { createFakeStore, TRANSFER_ID, transferResult } from "./support/fakes";

const OWNER = "whatsapp:+34600000000";

function inbound(fields: Record<string, string>): Array<[string, string]> {
  return Object.entries({ From: OWNER, To: "whatsapp:+14155238886", MessageSid: "SM" + "1".repeat(32), AccountSid: "AC" + "0".repeat(32), ...fields });
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("Twilio inbound handling", () => {
  it("answers a command without moving anything while switched off in Funciones", async () => {
    const store = createFakeStore({});
    const deps = { ownerWhatsappTo: OWNER, locale: "es" as const, store, switchedOff: async () => "transfers" as const };
    const res = await handleTwilioMessage(inbound({ ButtonPayload: `approve:${TRANSFER_ID}` }), deps);
    expect(res.outcome).toEqual({ kind: "switched_off" });
    expect(res.reply).toBe("Los traspasos están apagados en Funciones. No se ha hecho nada.");
    expect((await handleTwilioMessage(inbound({ Body: "hola" }), deps)).reply).toBeNull();
    expect(store.approveCalls).toHaveLength(0);
  });

  it("ignores senders other than OWNER_WHATSAPP_TO", async () => {
    const store = createFakeStore({});
    const res = await handleTwilioMessage(inbound({ From: "whatsapp:+34611111111", Body: "APROBAR 3f2c1a4b" }), { ownerWhatsappTo: OWNER, locale: "es", store });
    expect(res).toEqual({ outcome: { kind: "not_owner" }, reply: null });
    expect(store.claimed).toHaveLength(0);
  });

  it("rejects payloads without a MessageSid", async () => {
    const store = createFakeStore({});
    const res = await handleTwilioMessage([["From", OWNER]], { ownerWhatsappTo: OWNER, locale: "es", store });
    expect(res.outcome).toEqual({ kind: "invalid_payload" });
  });

  it("de-duplicates by MessageSid", async () => {
    const store = createFakeStore({ claim: false });
    const res = await handleTwilioMessage(inbound({ ButtonPayload: `approve:${TRANSFER_ID}` }), { ownerWhatsappTo: OWNER, locale: "es", store });
    expect(res).toEqual({ outcome: { kind: "duplicate" }, reply: null });
    expect(store.approveCalls).toHaveLength(0);
  });

  it("approves from a quick-reply ButtonPayload with the spec reply", async () => {
    const store = createFakeStore({});
    const res = await handleTwilioMessage(inbound({ ButtonPayload: `approve:${TRANSFER_ID}`, Body: "✅ Aprobar" }), { ownerWhatsappTo: OWNER, locale: "en", store });
    expect(store.claimed).toEqual([{ source: "twilio", eventId: "SM" + "1".repeat(32) }]);
    expect(store.approveCalls).toEqual([TRANSFER_ID]);
    expect(res.reply).toBe("Transfer approved. Shop 1 and Shop 3 inventories updated.");
  });

  it("resolves a typed 8-char code to the unique pending transfer", async () => {
    const store = createFakeStore({ pendingIds: [TRANSFER_ID, "aaaaaaaa-0000-4000-8000-000000000000"] });
    const res = await handleTwilioMessage(inbound({ Body: "rechazar 3F2C1A4B" }), { ownerWhatsappTo: OWNER, locale: "es", store });
    expect(store.prefixCalls).toEqual(["3f2c1a4b"]);
    expect(store.rejectCalls).toEqual([{ id: TRANSFER_ID, reason: "Rechazado desde WhatsApp" }]);
    expect(res.reply).toBe("Traspaso rechazado. No se ha movido stock entre Shop 1 y Shop 3.");
  });

  it("explains when no pending transfer matches the code", async () => {
    const store = createFakeStore({ pendingIds: [] });
    const res = await handleTwilioMessage(inbound({ Body: "APROBAR 1a2b3c4d" }), { ownerWhatsappTo: OWNER, locale: "es", store });
    expect(res.outcome).toEqual({ kind: "no_match", code: "1a2b3c4d" });
    expect(res.reply).toBe("No hay ningún traspaso pendiente con el código 1a2b3c4d.");
    expect(store.approveCalls).toHaveLength(0);
  });

  it("asks for more characters when the code is ambiguous", async () => {
    const store = createFakeStore({ pendingIds: [TRANSFER_ID, "3f2c1a4b-0000-4000-8000-000000000000"] });
    const res = await handleTwilioMessage(inbound({ Body: "APROBAR 3f2c1a4b" }), { ownerWhatsappTo: OWNER, locale: "es", store });
    expect(res.outcome).toEqual({ kind: "ambiguous", code: "3f2c1a4b", count: 2 });
    expect(res.reply).toContain("coincide con 2 traspasos pendientes");
    expect(store.approveCalls).toHaveLength(0);
  });

  it("replies with help for anything else", async () => {
    const store = createFakeStore({});
    const res = await handleTwilioMessage(inbound({ Body: "hola" }), { ownerWhatsappTo: OWNER, locale: "es", store });
    expect(res.outcome).toEqual({ kind: "help" });
    expect(res.reply).toContain("responde APROBAR <código> o RECHAZAR <código>");
  });

  it("maps already-resolved and RPC errors to friendly texts", async () => {
    const already = createFakeStore({ approve: { ok: true, data: transferResult({ already_resolved: true }) } });
    expect((await handleTwilioMessage(inbound({ ButtonPayload: `approve:${TRANSFER_ID}` }), { ownerWhatsappTo: OWNER, locale: "es", store: already })).reply).toBe(
      "Este traspaso ya estaba aprobado; no se ha vuelto a mover stock.",
    );

    const conflict = createFakeStore({ reject: { ok: false, code: "TRANSFER_ALREADY_APPROVED" } });
    expect((await handleTwilioMessage(inbound({ ButtonPayload: `reject:${TRANSFER_ID}` }), { ownerWhatsappTo: OWNER, locale: "es", store: conflict })).reply).toBe(
      "No se puede rechazar: el traspaso ya fue aprobado y el stock ya se movió.",
    );

    const missing = createFakeStore({ approve: { ok: false, code: "TRANSFER_NOT_FOUND" } });
    expect((await handleTwilioMessage(inbound({ ButtonPayload: `approve:${TRANSFER_ID}` }), { ownerWhatsappTo: OWNER, locale: "en", store: missing })).reply).toBe(
      "Transfer not found. It may have been deleted.",
    );

    const broken = createFakeStore({ claim: "throw" });
    expect((await handleTwilioMessage(inbound({ ButtonPayload: `approve:${TRANSFER_ID}` }), { ownerWhatsappTo: OWNER, locale: "es", store: broken })).outcome).toEqual({
      kind: "error",
      stage: "claim",
    });
    expect(JSON.parse(String(vi.mocked(console.error).mock.calls[0][0]))).toMatchObject({ level: "error", event: "bot.twilio.claim_failed", err: { message: "db down" } });
  });
});
