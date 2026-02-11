import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

const ts = Date.now();
const ADMIN = {
  email: `karim-admin-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Deleg Admin",
};
const APPROVER1 = {
  email: `karim-approver1-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Approver One",
};
const APPROVER2 = {
  email: `karim-approver2-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Approver Two",
};
const MEMBER1 = {
  email: `karim-member1-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Member One",
};

let adminToken: string;
let approver1Token: string;
let approver2Token: string;
let member1Token: string;
let approver1Id: string;
let approver2Id: string;
let member1Id: string;
let tenantId: string;
let workflowId: string;
let reviewTransitionId: string;
let approver2ToApprover1DelegationId: string;

function asAdmin(req: request.Test) {
  return req
    .set("Authorization", `Bearer ${adminToken}`)
    .set("X-Tenant-ID", tenantId);
}

function asUser(req: request.Test, token: string) {
  return req
    .set("Authorization", `Bearer ${token}`)
    .set("X-Tenant-ID", tenantId);
}

beforeAll(async () => {
  const [adminRes, a1Res, a2Res, m1Res] = await Promise.all([
    request(app).post("/api/auth/register").send(ADMIN),
    request(app).post("/api/auth/register").send(APPROVER1),
    request(app).post("/api/auth/register").send(APPROVER2),
    request(app).post("/api/auth/register").send(MEMBER1),
  ]);

  adminToken = adminRes.body.data.accessToken;
  approver1Token = a1Res.body.data.accessToken;
  approver1Id = a1Res.body.data.user.id;
  approver2Token = a2Res.body.data.accessToken;
  approver2Id = a2Res.body.data.user.id;
  member1Token = m1Res.body.data.accessToken;
  member1Id = m1Res.body.data.user.id;

  // Create tenant
  const tenantRes = await request(app)
    .post("/api/tenants")
    .set("Authorization", `Bearer ${adminToken}`)
    .set("Idempotency-Key", randomUUID())
    .send({ name: "Delegation Corp", slug: `delegation-corp-${ts}` });
  tenantId = tenantRes.body.data.id;

  // Add all users to the tenant with appropriate roles
  await Promise.all([
    asAdmin(request(app).post(`/api/tenants/${tenantId}/members`))
      .set("Idempotency-Key", randomUUID())
      .send({ email: APPROVER1.email, role: "APPROVER" }),
    asAdmin(request(app).post(`/api/tenants/${tenantId}/members`))
      .set("Idempotency-Key", randomUUID())
      .send({ email: APPROVER2.email, role: "APPROVER" }),
    asAdmin(request(app).post(`/api/tenants/${tenantId}/members`))
      .set("Idempotency-Key", randomUUID())
      .send({ email: MEMBER1.email, role: "MEMBER" }),
  ]);

  // Create workflow with a SINGLE approval strategy transition
  const wfRes = await asAdmin(request(app).post("/api/workflows"))
    .set("Idempotency-Key", randomUUID())
    .send({
      name: `Delegation Flow ${ts}`,
      states: [
        { name: "Draft", stateType: "INITIAL", position: 0 },
        { name: "Review", stateType: "INTERMEDIATE", position: 1 },
        { name: "Published", stateType: "TERMINAL", position: 2 },
      ],
      transitions: [
        {
          name: "Request Review",
          fromStateName: "Draft",
          toStateName: "Review",
          requiresApproval: true,
          approvalStrategy: "SINGLE",
          rejectToStateName: "Draft",
          allowedRoles: ["ADMIN", "MEMBER"],
          approverRoles: ["APPROVER", "ADMIN"],
        },
        {
          name: "Publish",
          fromStateName: "Review",
          toStateName: "Published",
          requiresApproval: false,
          allowedRoles: ["ADMIN"],
        },
      ],
    });

  workflowId = wfRes.body.data.id;
  reviewTransitionId = wfRes.body.data.transitions.find(
    (t: any) => t.name === "Request Review",
  ).id;
}, 30_000);

async function createDraftItem(title: string) {
  const res = await asAdmin(request(app).post("/api/items"))
    .set("Idempotency-Key", randomUUID())
    .send({ workflowId, title });
  expect(res.status).toBe(201);
  return {
    itemId: res.body.data.id as string,
    itemVersion: res.body.data.version as number,
  };
}

async function createApprovalRequest(itemId: string, assigneeIds: string[]) {
  const res = await asAdmin(
    request(app).post(`/api/items/${itemId}/approval-requests`),
  )
    .set("Idempotency-Key", randomUUID())
    .send({ transitionId: reviewTransitionId, assigneeIds });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
}

//  Create delegation from approver A to member B, then B votes on behalf of A
describe("delegation: delegate votes on behalf of delegator (e2e)", () => {
  let delegationId: string;
  let itemId: string;
  let approvalRequestId: string;

  it("approver1 creates a delegation to member1", async () => {
    const res = await asUser(
      request(app).post("/api/approval-delegations"),
      approver1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ delegateId: member1Id });

    expect(res.status).toBe(201);
    delegationId = res.body.data.id;
    expect(res.body.data.delegatorId).toBe(approver1Id);
    expect(res.body.data.delegateId).toBe(member1Id);
    expect(res.body.data.isActive).toBe(true);
  });

  it("delegation appears in approver1's given list", async () => {
    const res = await asUser(
      request(app).get("/api/approval-delegations?direction=given"),
      approver1Token,
    );

    expect(res.status).toBe(200);
    const found = res.body.data.find((d: any) => d.id === delegationId);
    expect(found).toBeDefined();
    expect(found.isActive).toBe(true);
  });

  it("delegation appears in member1's received list", async () => {
    const res = await asUser(
      request(app).get("/api/approval-delegations?direction=received"),
      member1Token,
    );

    expect(res.status).toBe(200);
    const found = res.body.data.find((d: any) => d.id === delegationId);
    expect(found).toBeDefined();
  });

  it("member1 can vote on behalf of approver1 via delegation", async () => {
    // Create an item and approval request assigned to approver1
    const created = await createDraftItem("Delegated Approval Item");
    itemId = created.itemId;
    approvalRequestId = await createApprovalRequest(itemId, [approver1Id]);

    // member1 (the delegate) casts the vote
    const res = await asUser(
      request(app).post(`/api/approval-requests/${approvalRequestId}/vote`),
      member1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED", comment: "Approved via delegation" });

    expect(res.status).toBe(200);
    expect(res.body.data.delegatedFrom).toBeDefined();
    // delegatedFrom should point back at approver1 (the delegator)
    expect(res.body.data.delegator.id).toBe(approver1Id);
  });

  it("item auto-transitions to Review after SINGLE approval via delegate", async () => {
    const res = await asAdmin(request(app).get(`/api/items/${itemId}`));
    expect(res.status).toBe(200);
    expect(res.body.data.currentState.name).toBe("Review");
  });
});

// Self-delegation is rejected

describe("delegation: self-delegation is rejected (e2e)", () => {
  it("rejects delegation where delegateId equals the caller", async () => {
    const res = await asUser(
      request(app).post("/api/approval-delegations"),
      approver1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ delegateId: approver1Id });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("CANNOT_DELEGATE_TO_SELF");
  });
});

// Circular delegation is rejected (A->B then B->A)

describe("delegation: circular delegation is rejected (e2e)", () => {
  it("approver2 creates a delegation to approver1", async () => {
    const res = await asUser(
      request(app).post("/api/approval-delegations"),
      approver2Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ delegateId: approver1Id });

    expect(res.status).toBe(201);
    approver2ToApprover1DelegationId = res.body.data.id;
  });

  it("approver1 cannot create reverse delegation to approver2 (circular)", async () => {
    const res = await asUser(
      request(app).post("/api/approval-delegations"),
      approver1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ delegateId: approver2Id });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("CIRCULAR_DELEGATION");
  });
});

// Revoking a delegation works

describe("delegation: revoking a delegation (e2e)", () => {
  let delegationId: string;

  it("revokes approver2→approver1 delegation from previous test to free unique slot", async () => {
    const res = await asUser(
      request(app).delete(
        `/api/approval-delegations/${approver2ToApprover1DelegationId}`,
      ),
      approver2Token,
    );
    expect(res.status).toBe(200);
  });

  it("approver2 creates a new delegation to member1", async () => {
    const res = await asUser(
      request(app).post("/api/approval-delegations"),
      approver2Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ delegateId: member1Id });

    expect(res.status).toBe(201);
    delegationId = res.body.data.id;
  });

  it("approver2 revokes the delegation", async () => {
    const res = await asUser(
      request(app).delete(`/api/approval-delegations/${delegationId}`),
      approver2Token,
    );

    expect(res.status).toBe(200);
    expect(res.body.data.isActive).toBe(false);
  });

  it("revoking the same delegation again fails", async () => {
    const res = await asUser(
      request(app).delete(`/api/approval-delegations/${delegationId}`),
      approver2Token,
    );

    expect(res.status).toBe(409);
  });

  it("member1 cannot vote via the revoked delegation", async () => {
    // Create an item and approval request assigned to approver2
    const { itemId } = await createDraftItem("Revoked Delegation Item");
    const arId = await createApprovalRequest(itemId, [approver2Id]);

    // member1 tries to vote, should fail because delegation is revoked
    const res = await asUser(
      request(app).post(`/api/approval-requests/${arId}/vote`),
      member1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED" });

    expect(res.status).toBe(403);
  });
});

// Delegator who already voted directly blocks delegate from voting

describe("delegation: direct vote and delegated vote cannot coexist (e2e)", () => {
  it("delegate cannot vote if the delegator already voted directly", async () => {
    // approver1 has an active delegation to member1 (from the first describe)
    const { itemId } = await createDraftItem("Direct Vote First");
    const arId = await createApprovalRequest(itemId, [approver1Id]);

    // approver1 votes directly first
    const directRes = await asUser(
      request(app).post(`/api/approval-requests/${arId}/vote`),
      approver1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED" });

    expect(directRes.status).toBe(200);

    // The approval request is already resolved (SINGLE strategy, 1 vote), so member1's attempt should fail with ALREADY_RESOLVED
    const delegateRes = await asUser(
      request(app).post(`/api/approval-requests/${arId}/vote`),
      member1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED" });

    // With SINGLE strategy the request auto-resolves after the first vote
    expect(delegateRes.status).toBe(400);
    expect(delegateRes.body.error.code).toBe("ALREADY_RESOLVED");
  });

  it("delegator cannot vote if delegate already voted on their behalf", async () => {
    const { itemId } = await createDraftItem("Delegate Votes First");
    const arId = await createApprovalRequest(itemId, [approver1Id]);

    // member1 (delegate of approver1) votes first
    const delegateRes = await asUser(
      request(app).post(`/api/approval-requests/${arId}/vote`),
      member1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED" });

    expect(delegateRes.status).toBe(200);

    // approver1 tries to vote directly, request is already resolved
    const directRes = await asUser(
      request(app).post(`/api/approval-requests/${arId}/vote`),
      approver1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED" });

    expect(directRes.status).toBe(400);
    expect(directRes.body.error.code).toBe("ALREADY_RESOLVED");
  });
});
