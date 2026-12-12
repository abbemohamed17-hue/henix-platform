import { describe, expect, it } from "vitest";
import { htmlToText, parseInbound, sameSecret, splitAddress } from "@/lib/inbound-email";

describe("incoming email for the inbox", () => {
  it("reads plain JSON (Cloudflare worker, Zapier, Make)", () => {
    expect(parseInbound({ from: "Asha Farm <Asha@Farm.so>", subject: " 50 bags ", text: "Price?", message_id: "<m1@x>" }))
      .toEqual({ fromName: "Asha Farm", fromEmail: "asha@farm.so", subject: "50 bags", body: "Price?", messageId: "<m1@x>" });
  });
  it("reads Postmark JSON", () => {
    const m = parseInbound({ FromFull: { Email: "omar@mail.so", Name: "Omar" }, Subject: "Torn bag", TextBody: "", HtmlBody: "<p>Bag<br>torn &amp; wet</p>",
      Headers: [{ Name: "Message-ID", Value: "<pm@x>" }] });
    expect(m).toEqual({ fromName: "Omar", fromEmail: "omar@mail.so", subject: "Torn bag", body: "Bag\ntorn & wet", messageId: "<pm@x>" });
  });
  it("reads SendGrid and Mailgun form fields", () => {
    expect(parseInbound({ from: "x@y.so", subject: "Hi", text: "Body", headers: "Subject: Hi\nMessage-ID: <sg@x>\n" }).messageId).toBe("<sg@x>");
    expect(parseInbound({ sender: "z@y.so", subject: "Hi", "body-plain": "Body", "Message-Id": "<mg@x>" }))
      .toMatchObject({ fromEmail: "z@y.so", body: "Body", messageId: "<mg@x>" });
  });
  it("drops scripts from HTML and splits addresses", () => {
    expect(htmlToText("<script>alert(1)</script><div>Hi</div>")).toBe("Hi");
    expect(splitAddress("plain@x.so")).toEqual({ name: null, email: "plain@x.so" });
  });
  it("compares the secret only when it matches exactly", () => {
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abc", "abd")).toBe(false);
    expect(sameSecret("", "")).toBe(false);
    expect(sameSecret("ab", "abc")).toBe(false);
  });
});
