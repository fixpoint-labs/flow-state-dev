// FIX-3156 slice 2: the start secret `ready` reports rides only on requests to that page's own
// origin. The page never reads it; any other origin never gets it, even one the page names.
import { describe, expect, it } from "vitest";
import { START_SECRET_HEADER, withStartSecretHeader } from "../src/start-secret";

const granted = { origin: "http://127.0.0.1:4100", secret: "s3cret" };

describe("the start secret header", () => {
  it("is added to a request to the reported origin", () => {
    expect(withStartSecretHeader("http://127.0.0.1:4100/api/flows/app-admin-plugin-upload?name=a", { Accept: "*/*" }, granted)).toEqual({ Accept: "*/*", [START_SECRET_HEADER]: "s3cret" });
  });

  it("is never added to another origin: another port, host or scheme", () => {
    for (const url of ["http://127.0.0.1:4101/api/flows/x", "http://localhost:4100/api/flows/x", "https://127.0.0.1:4100/x", "https://example.com/x"]) {
      expect(withStartSecretHeader(url, { Accept: "*/*" }, granted)).toEqual({ Accept: "*/*" });
    }
  });

  it("is taken off a request elsewhere that carries one, and off every request while no page is ready", () => {
    expect(withStartSecretHeader("https://example.com/x", { [START_SECRET_HEADER]: "forged" }, granted)).toEqual({});
    expect(withStartSecretHeader("http://127.0.0.1:4100/x", { [START_SECRET_HEADER]: "forged" }, undefined)).toEqual({});
  });

  it("is the app's own header name", async () => {
    const { APP_START_SECRET_HEADER } = await import("@flow-state-dev/app/react");
    expect(START_SECRET_HEADER).toBe(APP_START_SECRET_HEADER);
  });
});
