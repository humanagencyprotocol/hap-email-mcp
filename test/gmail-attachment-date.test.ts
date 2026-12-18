/**
 * get_attachment in the Gmail adapter returns the message date next to the
 * file. Pure: a fake client stands in for the Gmail API.
 */
import { describe, it, expect } from "vitest";
import { callGmailTool } from "../src/live/gmail/dispatch.js";

const INTERNAL_DATE = String(Date.UTC(2026, 0, 15, 10, 30, 0));

const fakeClient = {
  async getFull(id: string) {
    return {
      id, threadId: "t1", internalDate: INTERNAL_DATE, labelIds: ["INBOX"],
      payload: { headers: [], parts: [{ filename: "a.txt", mimeType: "text/plain", body: { attachmentId: "att1" } }] },
    };
  },
  async getAttachmentData() { return Buffer.from("hello"); },
} as any;

describe("gmail get_attachment", () => {
  it("returns received_at (ISO) of the message, and keeps the payload fields", async () => {
    const got = (await callGmailTool("get_attachment", { message_id: "m1", index: 0 }, {} as NodeJS.ProcessEnv, fakeClient)) as any;
    expect(got.received_at).toBe("2026-01-15T10:30:00.000Z");
    expect(got.message_id).toBe("m1");
    expect(got.filename).toBe("a.txt");
    expect(Buffer.from(got.contentBase64, "base64").toString()).toBe("hello");
  });
});
