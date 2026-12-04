import { afterEach, expect, test, vi } from "vitest";
import { fetchShowById } from "./fetch-show-by-id";

vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));
vi.mock("@/lib/utils/cookies", () => ({
  getAuthCookies: vi.fn().mockResolvedValue([]),
  formatCookieHeader: vi.fn().mockReturnValue("accessToken=fixture"),
}));
vi.mock("@/lib/utils/tokens", () => ({ refreshClientTokens: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  "rejects show id %s before sending a request",
  async (id) => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);

    await expect(fetchShowById(id)).resolves.toEqual({ data: null, error: "Invalid show id" });
    expect(request).not.toHaveBeenCalled();
  },
);

test("loads a show through the configured API with its auth cookies", async () => {
  vi.stubEnv("API_URL", "https://api.example.com");
  const show = { id: 42, name: "Fixture Show" };
  const request = vi.fn().mockResolvedValue(Response.json({ data: show }));
  vi.stubGlobal("fetch", request);

  await expect(fetchShowById(42)).resolves.toEqual({ data: show, error: null });
  expect(request).toHaveBeenCalledWith(
    "https://api.example.com/api/v1/shows/42",
    expect.objectContaining({ redirect: "error", headers: { Cookie: "accessToken=fixture" } }),
  );
});

test("passes lookup failure details as arguments to the log", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, {
    status: 404,
    statusText: "Not Found",
  })));

  await expect(fetchShowById(42)).resolves.toEqual({ data: null, error: "HTTP error: Not Found" });
  expect(log).toHaveBeenCalledWith(
    "[fetchShowById] - error fetching show with id",
    42,
    ":",
    "HTTP error: Not Found",
  );
});
