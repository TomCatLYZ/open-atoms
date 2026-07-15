// Check-agent addition (2026-07-15): this is security-relevant validation --
// `validateAskUserAnswer` is the one thing standing between a submitted
// answer and "did the user actually pick one of the options the UI offered,
// for the question that was actually asked on this run", so it's worth
// covering directly rather than relying only on the (also real, but
// end-to-end) manual verification run. `@atoms/db` is mocked rather than
// hitting a real Postgres connection -- there's no existing DB-mocking test
// in `apps/web` to mirror, so this establishes the pattern: mock just the
// two `db.query.*.findFirst` calls this module actually makes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AskUserQuestionPayload } from "@atoms/shared";

const findFirstAgentRuns = vi.fn();
const findFirstRunEvents = vi.fn();

vi.mock("@atoms/db", () => ({
  agentRuns: {},
  runEvents: {},
  getDb: () => ({
    query: {
      agentRuns: { findFirst: findFirstAgentRuns },
      runEvents: { findFirst: findFirstRunEvents },
    },
  }),
}));

const { validateAskUserAnswer } = await import("./ask-user-answers");

const RUN_ID = "11111111-1111-1111-1111-111111111111";

function questionPayload(overrides?: Partial<AskUserQuestionPayload>): AskUserQuestionPayload {
  return {
    toolUseId: "tool-1",
    questions: [
      {
        question: "Which auth method?",
        header: "Auth",
        multiSelect: false,
        options: [
          { label: "Email/password", description: "Classic form-based login." },
          { label: "OAuth", description: "Sign in with a third-party provider." },
        ],
      },
    ],
    ...overrides,
  };
}

describe("validateAskUserAnswer", () => {
  beforeEach(() => {
    findFirstAgentRuns.mockReset();
    findFirstRunEvents.mockReset();
  });

  it("rejects when the run does not exist", async () => {
    findFirstAgentRuns.mockResolvedValue(undefined);

    const result = await validateAskUserAnswer(RUN_ID, {});

    expect(result).toEqual({ success: false, error: "Run not found" });
    expect(findFirstRunEvents).not.toHaveBeenCalled();
  });

  it("rejects when the run has no pending ask_user_question event", async () => {
    findFirstAgentRuns.mockResolvedValue({ id: RUN_ID });
    findFirstRunEvents.mockResolvedValue(undefined);

    const result = await validateAskUserAnswer(RUN_ID, { "Which auth method?": "OAuth" });

    expect(result.success).toBe(false);
  });

  it("rejects an answer keyed by a question that was never asked", async () => {
    findFirstAgentRuns.mockResolvedValue({ id: RUN_ID });
    findFirstRunEvents.mockResolvedValue({ payload: questionPayload() });

    const result = await validateAskUserAnswer(RUN_ID, { "Some other question?": "OAuth" });

    expect(result).toEqual({
      success: false,
      error: '"Some other question?" was not one of the questions asked',
    });
  });

  it("rejects an option label that was never offered (tampering)", async () => {
    findFirstAgentRuns.mockResolvedValue({ id: RUN_ID });
    findFirstRunEvents.mockResolvedValue({ payload: questionPayload() });

    const result = await validateAskUserAnswer(RUN_ID, { "Which auth method?": "Admin backdoor" });

    expect(result).toEqual({
      success: false,
      error: '"Admin backdoor" is not a valid option for "Which auth method?"',
    });
  });

  it("rejects a multiSelect answer if any one of the comma-separated labels was never offered", async () => {
    findFirstAgentRuns.mockResolvedValue({ id: RUN_ID });
    findFirstRunEvents.mockResolvedValue({
      payload: questionPayload({
        questions: [
          {
            question: "Which features?",
            header: "Features",
            multiSelect: true,
            options: [
              { label: "Search", description: "" },
              { label: "Comments", description: "" },
            ],
          },
        ],
      }),
    });

    const result = await validateAskUserAnswer(RUN_ID, { "Which features?": "Search, Comments, Admin panel" });

    expect(result).toEqual({
      success: false,
      error: '"Admin panel" is not a valid option for "Which features?"',
    });
  });

  it("accepts a valid single-select answer", async () => {
    findFirstAgentRuns.mockResolvedValue({ id: RUN_ID });
    findFirstRunEvents.mockResolvedValue({ payload: questionPayload() });

    const result = await validateAskUserAnswer(RUN_ID, { "Which auth method?": "OAuth" });

    expect(result).toEqual({
      success: true,
      answer: { toolUseId: "tool-1", answers: { "Which auth method?": "OAuth" } },
    });
  });

  it("accepts a valid multiSelect answer with every label actually offered", async () => {
    findFirstAgentRuns.mockResolvedValue({ id: RUN_ID });
    findFirstRunEvents.mockResolvedValue({
      payload: questionPayload({
        questions: [
          {
            question: "Which features?",
            header: "Features",
            multiSelect: true,
            options: [
              { label: "Search", description: "" },
              { label: "Comments", description: "" },
            ],
          },
        ],
      }),
    });

    const result = await validateAskUserAnswer(RUN_ID, { "Which features?": "Search, Comments" });

    expect(result).toEqual({
      success: true,
      answer: { toolUseId: "tool-1", answers: { "Which features?": "Search, Comments" } },
    });
  });
});
