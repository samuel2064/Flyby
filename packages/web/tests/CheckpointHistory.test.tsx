import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CheckpointHistory } from "../src/components/CheckpointHistory";
import { parseCheckpointHistoryResponse } from "../src/api/history";
import { getCheckpointHistory } from "../src/api/history";

vi.mock("../src/api/history", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/history")>();
  return {
    ...actual,
    getCheckpointHistory: vi.fn(),
  };
});

const mockGet = vi.mocked(getCheckpointHistory);

const sampleResponse = {
  data: {
    checkpointId: "ck-jfk-main",
    airportCode: "JFK",
    airportName: "John F. Kennedy International",
    name: "Main checkpoint",
    windowHours: 4,
    bucketMinutes: 30,
    reportCount: 3,
    history: [
      { time: "2026-12-11T18:00:00.000Z", minutes: 12, count: 1 },
      { time: "2026-12-11T18:30:00.000Z", minutes: 18, count: 2 },
    ],
  },
};

function setOnline(online: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
}

describe("CheckpointHistory", () => {
  beforeEach(() => {
    mockGet.mockReset();
    setOnline(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the panel closed until the expander is clicked", () => {
    render(<CheckpointHistory checkpointId="ck-jfk-main" />);
    expect(screen.getByRole("button", { name: "4-hour history" })).toBeInTheDocument();
    expect(screen.queryByTestId("checkpoint-history-panel")).not.toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("loads history on first expand and renders the chart", async () => {
    mockGet.mockResolvedValue(sampleResponse);
    render(<CheckpointHistory checkpointId="ck-jfk-main" />);

    fireEvent.click(screen.getByRole("button", { name: "4-hour history" }));

    expect(screen.getByTestId("wait-history-loading")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("wait-history-chart")).toBeInTheDocument());
    expect(mockGet).toHaveBeenCalledWith("ck-jfk-main", 4, 30, expect.any(AbortSignal));
    expect(screen.getByRole("button", { name: "Hide history" })).toBeInTheDocument();
    expect(screen.getByText(/3 reports in the last 4 hours/)).toBeInTheDocument();
  });

  it("renders the empty state with a link to the page's single report action", async () => {
    mockGet.mockResolvedValue({ ...sampleResponse, data: { ...sampleResponse.data, reportCount: 0, history: [] } });
    render(
      <CheckpointHistory
        checkpointId="ck-jfk-main"
        reportActionHref="#report-wait-time-action"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "4-hour history" }));

    await waitFor(() => expect(screen.getByTestId("wait-history-empty")).toBeInTheDocument());
    const cta = screen.getByRole("link", { name: "Report a wait time" });
    expect(cta).toHaveAttribute("href", "#report-wait-time-action");
    expect(screen.queryByRole("button", { name: "Report a wait time" })).not.toBeInTheDocument();
  });

  it("settles to the error state on failure and retries on demand", async () => {
    mockGet.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(sampleResponse);
    render(<CheckpointHistory checkpointId="ck-jfk-main" />);

    fireEvent.click(screen.getByRole("button", { name: "4-hour history" }));

    await waitFor(() => expect(screen.getByTestId("wait-history-error")).toBeInTheDocument());
    expect(screen.queryByTestId("wait-history-loading")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry history" }));
    await waitFor(() => expect(screen.getByTestId("wait-history-chart")).toBeInTheDocument());
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it("renders the error state (not a cold start) for a malformed response", async () => {
    mockGet.mockResolvedValue({ data: { nope: true } } as never);
    render(<CheckpointHistory checkpointId="ck-jfk-main" />);

    fireEvent.click(screen.getByRole("button", { name: "4-hour history" }));

    await waitFor(() => expect(screen.getByTestId("wait-history-error")).toBeInTheDocument());
  });

  it("shows the offline state when the browser is offline", async () => {
    setOnline(false);
    render(<CheckpointHistory checkpointId="ck-jfk-main" />);

    fireEvent.click(screen.getByRole("button", { name: "4-hour history" }));

    await waitFor(() => expect(screen.getByTestId("wait-history-offline")).toBeInTheDocument());
    expect(mockGet).not.toHaveBeenCalled();
  });
});

describe("parseCheckpointHistoryResponse", () => {
  it("returns points and reportCount for a well-formed response", () => {
    const parsed = parseCheckpointHistoryResponse(sampleResponse);
    expect(parsed.reportCount).toBe(3);
    expect(parsed.points).toHaveLength(2);
  });

  it("throws for malformed responses", () => {
    expect(() => parseCheckpointHistoryResponse(null)).toThrow("Invalid history response");
    expect(() => parseCheckpointHistoryResponse({})).toThrow("Invalid history response");
    expect(() => parseCheckpointHistoryResponse({ data: { history: "nope", reportCount: 1 } })).toThrow(
      "Invalid history response",
    );
    expect(() => parseCheckpointHistoryResponse({ data: { history: [], reportCount: "3" } })).toThrow(
      "Invalid history response",
    );
  });
});
