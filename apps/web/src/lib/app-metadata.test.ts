import { describe, expect, it } from "vitest";
import {
  APP_VERSION,
  formatAppVersion,
  formatCloudHost,
} from "./app-metadata";

describe("app metadata", () => {
  it("formats app versions for display", () => {
    expect(formatAppVersion("0.1.0")).toBe("v0.1.0");
    expect(formatAppVersion("")).toBe("v0.0.0");
    expect(formatAppVersion(null)).toBe("v0.0.0");
  });

  it("formats cloud origins as compact hosts", () => {
    expect(formatCloudHost("https://liaoran.com")).toBe("liaoran.com");
    expect(formatCloudHost("http://localhost:8787/api")).toBe("localhost:8787");
    expect(formatCloudHost("")).toBe("local");
  });

  it("exposes the build-time web app version", () => {
    expect(APP_VERSION).toMatch(/^v\d+\.\d+\.\d+$/);
  });
});
