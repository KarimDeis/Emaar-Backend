export type Strategy = "SINGLE" | "ALL" | "QUORUM";
export type Decision = "APPROVED" | "REJECTED";
export type Status = "PENDING" | "APPROVED" | "REJECTED";

export function evaluateApprovalStrategy(
  strategy: Strategy,
  quorum: number | null,
  votes: Array<{ decision: Decision }>,
  totalApprovers: number,
): Status {
  const approvedCount = votes.filter((v) => v.decision === "APPROVED").length;
  const rejectedCount = votes.filter((v) => v.decision === "REJECTED").length;

  switch (strategy) {
    case "SINGLE":
      if (approvedCount >= 1) return "APPROVED";
      if (rejectedCount >= 1) return "REJECTED";
      return "PENDING";

    case "ALL":
      if (rejectedCount > 0) return "REJECTED";
      if (approvedCount >= totalApprovers) return "APPROVED";
      return "PENDING";

    case "QUORUM": {
      if (quorum == null) return "PENDING";
      if (approvedCount >= quorum) return "APPROVED";
      const remainingVotes = totalApprovers - approvedCount - rejectedCount;
      if (approvedCount + remainingVotes < quorum) return "REJECTED";
      return "PENDING";
    }

    default:
      throw new Error(`Unsupported approval strategy: ${strategy}`);
  }
}
