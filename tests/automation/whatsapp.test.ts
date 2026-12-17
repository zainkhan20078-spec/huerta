import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  chunkWhatsappText,
  computeTwilioSignature,
  createTwilioApi,
  sendTransferRequest,
  transferShortCode,
  TwilioApiError,
  twilioSignedUrl,
  twimlMessage,
  verifyTwilioSignature,
  WHATSAPP_MAX_MESSAGE_CHARS,
} from "@/lib/bot/whatsapp";
import { createFetchMock, formBody, jsonResponse } from "./support/fakes";

const SID = "AC" + "0123456789abcdef".repeat(2);
const TOKEN = "twilio-auth-token";
const FROM = "whatsapp:+14155238886";
const TO = "whatsapp:+34600000000";
const TRANSFER_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

function messageSid(n: number): string {
  return "SM" + String(n).padStart(32, "0");
}

describe("Twilio webhook signature", () => {
  // Twilio's documented example request.
  const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
  const params: Array<[string, string]> = [
    ["Digits", "1234"],
    ["To", "+18005551212"],
    ["From", "+12349013030"],
    ["Caller", "+12349013030"],
    ["CallSid", "CA1234567890ABCDE"],
  ];

  it("matches a vector computed independently in the test (and Twilio's published value)", () => {
    const data = url + "CallSidCA1234567890ABCDE" + "Caller+12349013030" + "Digits1234" + "From+12349013030" + "To+18005551212";
    const expected = createHmac("sha1", "12345").update(data, "utf8").digest("base64");
    expect(expected).toBe("0/KCTR6DLpKmkAf8muzZqo1nDgQ=");
    expect(computeTwilioSignature(url, params, "12345")).toBe(expected);
    expect(verifyTwilioSignature(url, params, expected, "12345")).toBe(true);
  });

  it("is independent of parameter order but rejects tampering", () => {
    const sig = computeTwilioSignature(url, params, "12345");
    expect(verifyTwilioSignature(url, [...params].reverse(), sig, "12345")).toBe(true);
    expect(verifyTwilioSignature(url, [...params.slice(1), ["Digits", "9999"]], sig, "12345")).toBe(false);
    expect(verifyTwilioSignature(url + "&x=1", params, sig, "12345")).toBe(false);
    expect(verifyTwilioSignature(url, params, sig, "other-token")).toBe(false);
    expect(verifyTwilioSignature(url, params, null, "12345")).toBe(false);
    expect(verifyTwilioSignature(url, params, "", "12345")).toBe(false);
  });

  it("signs the configured public URL plus path and query", () => {
    expect(twilioSignedUrl("https://frut.example.com/", "http://internal:3000/api/webhooks/bot?x=1")).toBe("https://frut.example.com/api/webhooks/bot?x=1");
  });
});

describe("Twilio REST client", () => {
  it("POSTs form-urlencoded messages with Basic auth", async () => {
    const { fetchImpl, calls } = createFetchMock(() => jsonResponse({ sid: messageSid(1), status: "queued" }, 201));
    const api = createTwilioApi({ accountSid: SID, authToken: TOKEN, from: FROM, fetchImpl });
    expect(await api.sendText({ to: TO, body: "Hola *jefe*" })).toEqual([messageSid(1)]);

    expect(calls[0].url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    expect(calls[0].headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(calls[0].headers.authorization).toBe(`Basic ${Buffer.from(`${SID}:${TOKEN}`).toString("base64")}`);
    const form = formBody(calls[0]);
    expect(form.get("From")).toBe(FROM);
    expect(form.get("To")).toBe(TO);
    expect(form.get("Body")).toBe("Hola *jefe*");
  });

  it("splits bodies over 1500 chars into ordered messages", async () => {
    let n = 0;
    const { fetchImpl, calls } = createFetchMock(() => jsonResponse({ sid: messageSid(++n), status: "queued" }, 201));
    const api = createTwilioApi({ accountSid: SID, authToken: TOKEN, from: FROM, fetchImpl });
    const lines = Array.from({ length: 120 }, (_, i) => `Línea ${i} ${"x".repeat(20)}`);
    const sids = await api.sendText({ to: TO, body: lines.join("\n") });

    expect(sids.length).toBeGreaterThan(1);
    const bodies = calls.map((c) => formBody(c).get("Body") ?? "");
    for (const b of bodies) expect(b.length).toBeLessThanOrEqual(WHATSAPP_MAX_MESSAGE_CHARS);
    expect(bodies.join("\n").split("\n")).toEqual(lines);
  });

  it("keeps ``` blocks balanced across chunks", () => {
    const text = "*Cierre*\n```" + Array.from({ length: 100 }, (_, i) => `fila ${i} ${"9".repeat(20)}`).join("\n") + "```";
    for (const chunk of chunkWhatsappText(text)) expect((chunk.split("```").length - 1) % 2).toBe(0);
  });

  it("maps Twilio errors", async () => {
    const { fetchImpl } = createFetchMock(() => jsonResponse({ code: 21211, message: "Invalid 'To' Phone Number", status: 400 }, 400));
    const api = createTwilioApi({ accountSid: SID, authToken: TOKEN, from: FROM, fetchImpl });
    const err = await api.sendText({ to: TO, body: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TwilioApiError);
    expect(err).toMatchObject({ code: "TWILIO_API", httpStatus: 400, twilioCode: 21211 });
    expect(String((err as Error).message)).not.toContain(TOKEN);
  });

  it("rejects malformed success responses", async () => {
    const { fetchImpl } = createFetchMock(() => jsonResponse({ ok: true }, 201));
    const api = createTwilioApi({ accountSid: SID, authToken: TOKEN, from: FROM, fetchImpl });
    await expect(api.sendText({ to: TO, body: "x" })).rejects.toMatchObject({ code: "TWILIO_BAD_RESPONSE" });
  });
});

describe("sendTransferRequest", () => {
  it("uses the Content template (quick replies) when configured", async () => {
    const { fetchImpl, calls } = createFetchMock(() => jsonResponse({ sid: messageSid(7), status: "queued" }, 201));
    const api = createTwilioApi({ accountSid: SID, authToken: TOKEN, from: FROM, fetchImpl });
    const contentSid = "HX" + "a".repeat(32);
    const sid = await sendTransferRequest(api, { to: TO, transferId: TRANSFER_ID, summary: "Shop 1 pide 2 cajas", body: "ignored", locale: "es", contentSid });

    expect(sid).toBe(messageSid(7));
    const form = formBody(calls[0]);
    expect(form.get("ContentSid")).toBe(contentSid);
    expect(JSON.parse(form.get("ContentVariables") ?? "{}")).toEqual({ "1": "Shop 1 pide 2 cajas", "2": TRANSFER_ID });
    expect(form.get("Body")).toBeNull();
  });

  it("falls back to plain text with typed-reply instructions", async () => {
    const { fetchImpl, calls } = createFetchMock(() => jsonResponse({ sid: messageSid(8), status: "queued" }, 201));
    const api = createTwilioApi({ accountSid: SID, authToken: TOKEN, from: FROM, fetchImpl });
    await sendTransferRequest(api, { to: TO, transferId: TRANSFER_ID, summary: "s", body: "*Shop 1 pide 2 cajas*", locale: "es", contentSid: null });
    const body = formBody(calls[0]).get("Body");
    expect(transferShortCode(TRANSFER_ID)).toBe("1a2b3c4d");
    expect(body).toBe("*Shop 1 pide 2 cajas*\n\nResponde APROBAR 1a2b3c4d o RECHAZAR 1a2b3c4d");
  });
});

describe("TwiML", () => {
  it("escapes the reply and supports an empty acknowledgement", () => {
    expect(twimlMessage("Traspaso <ok> & listo")).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Message>Traspaso &lt;ok&gt; &amp; listo</Message></Response>',
    );
    expect(twimlMessage(null)).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  });
});
