import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

const ts = Date.now();
const ADMIN = {
  email: `karim-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Admin User",
};
const APPROVER_1 = {
  email: `approver1-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Approver One",
};
const APPROVER_2 = {
  email: `approver2-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Approver Two",
};
const APPROVER_3 = {
  email: `approver3-${ts}@test.com`,
  password: "Password123!@",
  displayName: "Approver Three",
};

let adminToken: string;
let approver1Token: string;
let approver2Token: string;
let approver3Token: string;
let approver1Id: string;
let approver2Id: string;
let approver3Id: string;
let tenantId: string;
let workflowId: string;
let reviewTransitionId: string;

function asAdmin(req: request.Test) {
  return req
    .set("Authorization", `Bearer ${adminToken}`)
    .set("X-Tenant-ID", tenantId);
}

function asApprover(req: request.Test, token: string) {
  return req
    .set("Authorization", `Bearer ${token}`)
    .set("X-Tenant-ID", tenantId);
}

beforeAll(async () => {
  const [adminRes, a1Res, a2Res, a3Res] = await Promise.all([
    request(app).post("/api/auth/register").send(ADMIN),
    request(app).post("/api/auth/register").send(APPROVER_1),
    request(app).post("/api/auth/register").send(APPROVER_2),
    request(app).post("/api/auth/register").send(APPROVER_3),
  ]);

  adminToken = adminRes.body.data.accessToken;
  approver1Token = a1Res.body.data.accessToken;
  approver1Id = a1Res.body.data.user.id;
  approver2Token = a2Res.body.data.accessToken;
  approver2Id = a2Res.body.data.user.id;
  approver3Token = a3Res.body.data.accessToken;
  approver3Id = a3Res.body.data.user.id;

  // create tenant
  const tenantRes = await request(app)
    .post("/api/tenants")
    .set("Authorization", `Bearer ${adminToken}`)
    .set("Idempotency-Key", randomUUID())
    .send({ name: "Approval Corp", slug: `approval-corp-${ts}` });
  tenantId = tenantRes.body.data.id;

  // add approvers to that tenant
  await Promise.all([
    asAdmin(request(app).post(`/api/tenants/${tenantId}/members`))
      .set("Idempotency-Key", randomUUID())
      .send({ email: APPROVER_1.email, role: "APPROVER" }),
    asAdmin(request(app).post(`/api/tenants/${tenantId}/members`))
      .set("Idempotency-Key", randomUUID())
      .send({ email: APPROVER_2.email, role: "APPROVER" }),
    asAdmin(request(app).post(`/api/tenants/${tenantId}/members`))
      .set("Idempotency-Key", randomUUID())
      .send({ email: APPROVER_3.email, role: "APPROVER" }),
  ]);

  // create workflow with approval required transition (QUORUM, 2 of 3)
  const wfRes = await asAdmin(request(app).post("/api/workflows"))
    .set("Idempotency-Key", randomUUID())
    .send({
      name: `Approval Flow ${ts}`,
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
          approvalStrategy: "QUORUM",
          approvalQuorum: 2,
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

describe("approval with QUORUM strategy (e2e)", () => {
  let itemId: string;
  let itemVersion: number;
  let approvalRequestId: string;

  it("creates an item in Draft state", async () => {
    const res = await asAdmin(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId, title: "Needs Approval" });

    expect(res.status).toBe(201);
    itemId = res.body.data.id;
    itemVersion = res.body.data.version;
    expect(res.body.data.currentState.name).toBe("Draft");
  });

  it("rejects transition without approval", async () => {
    const res = await asAdmin(
      request(app).post(`/api/items/${itemId}/transitions`),
    )
      .set("Idempotency-Key", randomUUID())
      .send({ transitionId: reviewTransitionId, version: itemVersion });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("APPROVAL_REQUIRED");
  });

  it("creates an approval request with 3 approvers", async () => {
    const res = await asAdmin(
      request(app).post(`/api/items/${itemId}/approval-requests`),
    )
      .set("Idempotency-Key", randomUUID())
      .send({
        transitionId: reviewTransitionId,
        assigneeIds: [approver1Id, approver2Id, approver3Id],
      });

    expect(res.status).toBe(201);
    approvalRequestId = res.body.data.id;
    expect(res.body.data.assignees).toHaveLength(3);
  });

  it("first vote does not resolve (quorum = 2)", async () => {
    const res = await asApprover(
      request(app).post(`/api/approval-requests/${approvalRequestId}/vote`),
      approver1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED", comment: "Looks good" });

    expect(res.status).toBe(200);

    // item should still be in Draft (quorum not met)
    const item = await asAdmin(request(app).get(`/api/items/${itemId}`));
    expect(item.body.data.currentState.name).toBe("Draft");
  });

  it("second vote reaches quorum and auto-transitions the item", async () => {
    const res = await asApprover(
      request(app).post(`/api/approval-requests/${approvalRequestId}/vote`),
      approver2Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED" });

    expect(res.status).toBe(200);

    // quorum met = approval auto-transitions item to Review
    const item = await asAdmin(request(app).get(`/api/items/${itemId}`));
    expect(item.body.data.currentState.name).toBe("Review");
  });

  it("third approver cannot vote on a resolved request", async () => {
    const res = await asApprover(
      request(app).post(`/api/approval-requests/${approvalRequestId}/vote`),
      approver3Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "APPROVED" });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("ALREADY_RESOLVED");
  });
});

describe("approval rejection flow (e2e)", () => {
  let itemId: string;
  let itemVersion: number;
  let approvalRequestId: string;

  it("creates another item for rejection testing", async () => {
    const res = await asAdmin(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId, title: "Will Be Rejected" });

    expect(res.status).toBe(201);
    itemId = res.body.data.id;
    itemVersion = res.body.data.version;
  });

  it("creates an approval request", async () => {
    const res = await asAdmin(
      request(app).post(`/api/items/${itemId}/approval-requests`),
    )
      .set("Idempotency-Key", randomUUID())
      .send({
        transitionId: reviewTransitionId,
        assigneeIds: [approver1Id, approver2Id, approver3Id],
      });

    expect(res.status).toBe(201);
    approvalRequestId = res.body.data.id;
  });

  it("two rejections make quorum mathematically impossible → REJECTED and auto-transitions to Draft", async () => {
    await asApprover(
      request(app).post(`/api/approval-requests/${approvalRequestId}/vote`),
      approver1Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "REJECTED", comment: "Not ready" });

    const res = await asApprover(
      request(app).post(`/api/approval-requests/${approvalRequestId}/vote`),
      approver2Token,
    )
      .set("Idempotency-Key", randomUUID())
      .send({ decision: "REJECTED" });

    expect(res.status).toBe(200);

    // item auto transitions back to Draft (rejectToStateName = "Draft")
    const item = await asAdmin(request(app).get(`/api/items/${itemId}`));
    expect(item.body.data.currentState.name).toBe("Draft");
  });
});
