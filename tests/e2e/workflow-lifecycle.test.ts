import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

let accessToken: string;
let tenantId: string;
let workflowId: string;
let itemId: string;
let transitionId: string;
let itemVersion: number;

const EMAIL = `karim-${Date.now()}@test.com`;
const PASSWORD = "Password123!@";

function authed(req: request.Test) {
  return req.set("Authorization", `Bearer ${accessToken}`);
}

function withTenant(req: request.Test) {
  return authed(req).set("X-Tenant-ID", tenantId);
}

describe("workflow lifecycle (e2e)", () => {
  beforeAll(async () => {
    const registerRes = await request(app)
      .post("/api/auth/register")
      .send({ email: EMAIL, password: PASSWORD, displayName: "E2E Runner" });
    accessToken = registerRes.body.data.accessToken;

    const tenantRes = await authed(request(app).post("/api/tenants"))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Test Corp", slug: `test-corp-${Date.now()}` });
    tenantId = tenantRes.body.data.id;
  });

  it("creates a workflow with states and transitions", async () => {
    const res = await withTenant(request(app).post("/api/workflows"))
      .set("Idempotency-Key", randomUUID())
      .send({
        name: `Invoice Flow ${Date.now()}`,
        states: [
          { name: "Draft", stateType: "INITIAL", position: 0 },
          { name: "Submitted", stateType: "INTERMEDIATE", position: 1 },
          { name: "Approved", stateType: "TERMINAL", position: 2 },
        ],
        transitions: [
          {
            name: "Submit",
            fromStateName: "Draft",
            toStateName: "Submitted",
            requiresApproval: false,
            allowedRoles: ["ADMIN", "MEMBER"],
          },
          {
            name: "Approve",
            fromStateName: "Submitted",
            toStateName: "Approved",
            requiresApproval: false,
            allowedRoles: ["ADMIN"],
          },
        ],
      });

    expect(res.status).toBe(201);
    workflowId = res.body.data.id;
    expect(workflowId).toBeDefined();
    expect(res.body.data.states).toHaveLength(3);
    expect(res.body.data.transitions).toHaveLength(2);
  });

  it("creates an item in the workflow", async () => {
    const res = await withTenant(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId, title: "Invoice #1042" });

    expect(res.status).toBe(201);
    itemId = res.body.data.id;
    itemVersion = res.body.data.version;
    expect(res.body.data.title).toBe("Invoice #1042");
  });

  it("fetches the item with available transitions", async () => {
    const res = await withTenant(request(app).get(`/api/items/${itemId}`));

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(itemId);
    const transitions = res.body.data.availableTransitions;
    expect(transitions.length).toBeGreaterThanOrEqual(1);

    const submit = transitions.find((t: any) => t.name === "Submit");
    expect(submit).toBeDefined();
    transitionId = submit.id;
  });

  it("transitions the item from Draft to Submitted", async () => {
    const res = await withTenant(
      request(app).post(`/api/items/${itemId}/transitions`),
    )
      .set("Idempotency-Key", randomUUID())
      .send({ transitionId, version: itemVersion });

    expect(res.status).toBe(200);
    expect(res.body.data.currentState.name).toBe("Submitted");
    expect(res.body.data.version).toBe(itemVersion + 1);
  });

  it("rejects transition with stale version (optimistic locking)", async () => {
    const transitions = await withTenant(
      request(app).get(`/api/items/${itemId}/transitions`),
    );
    const approveTransition = transitions.body.data.find(
      (t: any) => t.name === "Approve",
    );

    const res = await withTenant(
      request(app).post(`/api/items/${itemId}/transitions`),
    )
      .set("Idempotency-Key", randomUUID())
      .send({ transitionId: approveTransition.id, version: itemVersion }); // stale!

    expect(res.status).toBe(409);
  });
});
