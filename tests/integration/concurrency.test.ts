import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

let accessToken: string;
let tenantId: string;
let workflowId: string;
let itemId: string;
let itemVersion: number;
let submitTransitionId: string;
let approveTransitionId: string;

const EMAIL = `karim${Date.now()}@test.com`;
const PASSWORD = "Password123!@";

function authed(req: request.Test) {
  return req.set("Authorization", `Bearer ${accessToken}`);
}

function withTenant(req: request.Test) {
  return authed(req).set("X-Tenant-ID", tenantId);
}

beforeAll(async () => {
  // register + login
  const reg = await request(app).post("/api/auth/register").send({
    email: EMAIL,
    password: PASSWORD,
    displayName: "Concurrency Tester",
  });
  accessToken = reg.body.data.accessToken;

  // create tenant
  const t = await authed(request(app).post("/api/tenants"))
    .set("Idempotency-Key", randomUUID())
    .send({ name: "Concurrency Corp", slug: `cc-${Date.now()}` });
  tenantId = t.body.data.id;

  const wf = await withTenant(request(app).post("/api/workflows"))
    .set("Idempotency-Key", randomUUID())
    .send({
      name: `Concurrent Flow ${Date.now()}`,
      states: [
        { name: "Draft", stateType: "INITIAL", position: 0 },
        { name: "Review", stateType: "INTERMEDIATE", position: 1 },
        { name: "Done", stateType: "TERMINAL", position: 2 },
      ],
      transitions: [
        {
          name: "Submit",
          fromStateName: "Draft",
          toStateName: "Review",
          requiresApproval: false,
          allowedRoles: ["ADMIN", "MEMBER"],
        },
        {
          name: "Approve",
          fromStateName: "Review",
          toStateName: "Done",
          requiresApproval: false,
          allowedRoles: ["ADMIN"],
        },
      ],
    });
  workflowId = wf.body.data.id;
  submitTransitionId = wf.body.data.transitions.find(
    (t: any) => t.name === "Submit",
  ).id;
  approveTransitionId = wf.body.data.transitions.find(
    (t: any) => t.name === "Approve",
  ).id;

  // create item
  const item = await withTenant(request(app).post("/api/items"))
    .set("Idempotency-Key", randomUUID())
    .send({ workflowId, title: "Concurrent Item" });
  itemId = item.body.data.id;
  itemVersion = item.body.data.version;
});

describe("concurrent transitions (pessimistic + optimistic locking)", () => {
  it("only one transition succeeds when two fire at the same time", async () => {
    // both requests try to transition Draft
    const [r1, r2] = await Promise.all([
      withTenant(request(app).post(`/api/items/${itemId}/transitions`))
        .set("Idempotency-Key", randomUUID())
        .send({ transitionId: submitTransitionId, version: itemVersion }),
      withTenant(request(app).post(`/api/items/${itemId}/transitions`))
        .set("Idempotency-Key", randomUUID())
        .send({ transitionId: submitTransitionId, version: itemVersion }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // the successful one moved the item to Review
    const winner = r1.status === 200 ? r1 : r2;
    expect(winner.body.data.currentState.name).toBe("Review");
    itemVersion = winner.body.data.version;
  });

  it("item version incremented correctly after the race", async () => {
    const res = await withTenant(request(app).get(`/api/items/${itemId}`));
    expect(res.body.data.currentState.name).toBe("Review");
    expect(res.body.data.version).toBe(itemVersion);
  });
});

describe("idempotency key deduplication", () => {
  it("rejects concurrent duplicate requests with REQUEST_IN_PROGRESS", async () => {
    const key = randomUUID();

    const [r1, r2] = await Promise.all([
      withTenant(request(app).post("/api/items"))
        .set("Idempotency-Key", key)
        .send({ workflowId, title: "Idempotent Item A" }),
      withTenant(request(app).post("/api/items"))
        .set("Idempotency-Key", key)
        .send({ workflowId, title: "Idempotent Item A" }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    // one succeeds (201), the other sees statusCode=0 still processing (409)
    expect(statuses).toEqual([201, 409]);

    const rejected = r1.status === 409 ? r1 : r2;
    expect(rejected.body.error.code).toBe("REQUEST_IN_PROGRESS");
  });
});

describe("concurrent registration with same email", () => {
  it("only one registration succeeds", async () => {
    const email = `race-${Date.now()}@test.com`;
    const payload = { email, password: "Password123!@", displayName: "Racer" };

    const [r1, r2] = await Promise.all([
      request(app).post("/api/auth/register").send(payload),
      request(app).post("/api/auth/register").send(payload),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
  });
});
