import { evaluateApprovalStrategy } from "../../src/modules/approvals/approval-strategy";

describe("evaluateApprovalStrategy", () => {
  describe("SINGLE strategy", () => {
    it("approves when at least one vote is APPROVED", () => {
      const result = evaluateApprovalStrategy(
        "SINGLE",
        null,
        [{ decision: "APPROVED" }],
        3,
      );
      expect(result).toBe("APPROVED");
    });

    it("rejects when at least one vote is REJECTED", () => {
      const result = evaluateApprovalStrategy(
        "SINGLE",
        null,
        [{ decision: "REJECTED" }],
        3,
      );
      expect(result).toBe("REJECTED");
    });

    it("stays pending with no votes", () => {
      const result = evaluateApprovalStrategy("SINGLE", null, [], 3);
      expect(result).toBe("PENDING");
    });

    // first vote wins - if someone approves, a later reject doesn't matter
    it("approves even if there are also rejections (first-come)", () => {
      const result = evaluateApprovalStrategy(
        "SINGLE",
        null,
        [{ decision: "APPROVED" }, { decision: "REJECTED" }],
        3,
      );
      expect(result).toBe("APPROVED");
    });
  });

  describe("ALL strategy", () => {
    it("approves when every approver votes APPROVED", () => {
      const result = evaluateApprovalStrategy(
        "ALL",
        null,
        [
          { decision: "APPROVED" },
          { decision: "APPROVED" },
          { decision: "APPROVED" },
        ],
        3,
      );
      expect(result).toBe("APPROVED");
    });

    it("rejects immediately on any REJECTED vote", () => {
      const result = evaluateApprovalStrategy(
        "ALL",
        null,
        [{ decision: "APPROVED" }, { decision: "REJECTED" }],
        3,
      );
      expect(result).toBe("REJECTED");
    });

    it("stays pending when some approvers have not voted yet", () => {
      const result = evaluateApprovalStrategy(
        "ALL",
        null,
        [{ decision: "APPROVED" }, { decision: "APPROVED" }],
        3,
      );
      expect(result).toBe("PENDING");
    });

    it("stays pending with no votes", () => {
      const result = evaluateApprovalStrategy("ALL", null, [], 2);
      expect(result).toBe("PENDING");
    });
  });

  describe("QUORUM strategy", () => {
    it("approves when quorum is reached", () => {
      const result = evaluateApprovalStrategy(
        "QUORUM",
        2,
        [{ decision: "APPROVED" }, { decision: "APPROVED" }],
        4,
      );
      expect(result).toBe("APPROVED");
    });

    it("rejects when quorum becomes mathematically impossible", () => {
      // 4 approvers, quorum=3, 2 rejected + 0 approved = only 2 remaining, can't reach 3
      const result = evaluateApprovalStrategy(
        "QUORUM",
        3,
        [{ decision: "REJECTED" }, { decision: "REJECTED" }],
        4,
      );
      expect(result).toBe("REJECTED");
    });

    it("stays pending while quorum is still reachable", () => {
      const result = evaluateApprovalStrategy(
        "QUORUM",
        3,
        [{ decision: "APPROVED" }, { decision: "REJECTED" }],
        4,
      );
      expect(result).toBe("PENDING");
    });

    it("stays pending when quorum is null", () => {
      const result = evaluateApprovalStrategy(
        "QUORUM",
        null,
        [{ decision: "APPROVED" }],
        3,
      );
      expect(result).toBe("PENDING");
    });
  });
});
