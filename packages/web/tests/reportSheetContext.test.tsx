import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "@testing-library/jest-dom";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  ReportSheetProvider,
  useReportSheet,
} from "../src/contexts/ReportSheetContext";

// TIR-1432 regression: setReportedHandler stored the incoming handler through
// React's setState, which treats a function argument as an updater - the
// handler was invoked with the previous value and discarded. The sheet's
// onReported then became undefined, so post-report data refresh never ran and
// the sheet never auto-closed after a successful report.

const originalFetch = globalThis.fetch;

function Harness({ onRegister }: { onRegister: (fn: () => void) => void }) {
  const { openReportSheet, setReportedHandler } = useReportSheet();
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          const spy = vi.fn();
          onRegister(spy);
          setReportedHandler(spy);
        }}
      >
        register
      </button>
      <button type="button" onClick={() => openReportSheet("JFK")}>
        open
      </button>
    </div>
  );
}

function mockSubmitOk() {
  globalThis.fetch = vi.fn().mockResolvedValueOnce({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: () =>
      Promise.resolve({
        id: "rep-1",
        airport: "JFK",
        checkpoint: "Main",
        waitMinutes: 15,
        receivedAt: "2026-09-23T12:00:00Z",
      }),
  } as unknown as Response);
}

describe("ReportSheetContext reported-handler wiring", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("fires the registered reported handler after a successful report", async () => {
    const handlers: Array<() => void> = [];
    mockSubmitOk();

    render(
      <ReportSheetProvider>
        <Harness onRegister={(spy) => handlers.push(spy)} />
      </ReportSheetProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "register" }));
    fireEvent.click(screen.getByRole("button", { name: "open" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("radio", { name: /^15$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Submit report/i }));

    await waitFor(() => {
      expect(handlers[0]).toHaveBeenCalled();
    });
  });

  it("auto-closes the sheet after the success flash", async () => {
    mockSubmitOk();

    render(
      <ReportSheetProvider>
        <Harness onRegister={() => {}} />
      </ReportSheetProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "register" }));
    fireEvent.click(screen.getByRole("button", { name: "open" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("radio", { name: /^15$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Submit report/i }));

    await waitFor(() => {
      expect(screen.getByText(/Thanks! Your report is live/)).toBeInTheDocument();
    });

    // The success flash closes the sheet after ~2s (it used to hang open
    // because onReported threw on an undefined handler).
    await waitFor(
      () => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      },
      { timeout: 5_000 }
    );
  });

  it("auto-closes the sheet when NO reported handler was registered", async () => {
    mockSubmitOk();

    render(
      <ReportSheetProvider>
        <Harness onRegister={() => {}} />
      </ReportSheetProvider>
    );

    // Deliberately NOT clicking "register": this is the airport-detail path
    // (the "Report wait time" button on /airports/:code), where nothing ever
    // registers a handler. The provider's default handler used to be stored
    // as `undefined` (React calls a function passed to useState as a lazy
    // initializer), so onReported() threw, the auto-close timer was never
    // scheduled and the sheet stayed open over its own confirmation.
    fireEvent.click(screen.getByRole("button", { name: "open" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("radio", { name: /^15$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Submit report/i }));

    await waitFor(() => {
      expect(screen.getByText(/Thanks! Your report is live/)).toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      },
      { timeout: 5_000 }
    );
  });
});