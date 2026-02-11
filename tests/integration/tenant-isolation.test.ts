import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

const ts = Date.now();

const ADMIN_A = {
  email: `admin-a-${ts}@example.com`,
  password: "Password123!@",
  displayName: "Admin A",
};
const MEMBER_A = {
  email: `member-a-${ts}@example.com`,
  password: "Password123!@",
  displayName: "Member A",
};
const ADMIN_B = {
  email: `admin-b-${ts}@example.com`,
  password: "Password123!@",
  displayName: "Admin B",
};

let adminAToken: string;
let memberAToken: string;
let adminBToken: string;

let tenantAId: string;
let tenantBId: string;

let workflowAId: string;
let itemAId: string;

function asAdminA(req: request.Test) {
  return req
    .set("Authorization", `Bearer ${adminAToken}`)
    .set("X-Tenant-ID", tenantAId);
}

function asMemberA(req: request.Test) {
  return req
    .set("Authorization", `Bearer ${memberAToken}`)
    .set("X-Tenant-ID", tenantAId);
}

function asAdminB(req: request.Test) {
  return req
    .set("Authorization", `Bearer ${adminBToken}`)
    .set("X-Tenant-ID", tenantBId);
}

function asAdminBTargetingTenantA(req: request.Test) {
  return req
    .set("Authorization", `Bearer ${adminBToken}`)
    .set("X-Tenant-ID", tenantAId);
}

beforeAll(async () => {
  const [adminARes, memberARes, adminBRes] = await Promise.all([
    request(app).post("/api/auth/register").send(ADMIN_A),
    request(app).post("/api/auth/register").send(MEMBER_A),
    request(app).post("/api/auth/register").send(ADMIN_B),
  ]);

  adminAToken = adminARes.body.data.accessToken;
  memberAToken = memberARes.body.data.accessToken;
  adminBToken = adminBRes.body.data.accessToken;

  // Create Tenant A
  const tenantARes = await request(app)
    .post("/api/tenants")
    .set("Authorization", `Bearer ${adminAToken}`)
    .set("Idempotency-Key", randomUUID())
    .send({ name: "Tenant Alpha", slug: `tenant-alpha-${ts}` });
  tenantAId = tenantARes.body.data.id;

  //  Create Tenant B
  const tenantBRes = await request(app)
    .post("/api/tenants")
    .set("Authorization", `Bearer ${adminBToken}`)
    .set("Idempotency-Key", randomUUID())
    .send({ name: "Tenant Beta", slug: `tenant-beta-${ts}` });
  tenantBId = tenantBRes.body.data.id;

  // Add memberA to Tenant A as MEMBER
  await asAdminA(request(app).post(`/api/tenants/${tenantAId}/members`))
    .set("Idempotency-Key", randomUUID())
    .send({ email: MEMBER_A.email, role: "MEMBER" });

  // Create a workflow in Tenant A
  const wfRes = await asAdminA(request(app).post("/api/workflows"))
    .set("Idempotency-Key", randomUUID())
    .send({
      name: `Isolation Flow ${ts}`,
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
  workflowAId = wfRes.body.data.id;

  // Create an item in Tenant A
  const itemRes = await asAdminA(request(app).post("/api/items"))
    .set("Idempotency-Key", randomUUID())
    .send({ workflowId: workflowAId, title: "Tenant A Item" });
  itemAId = itemRes.body.data.id;
});

describe("cross-tenant isolation", () => {
  it("adminB cannot access Tenant A items (GET /api/items/:id)", async () => {
    const res = await asAdminBTargetingTenantA(
      request(app).get(`/api/items/${itemAId}`),
    );

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("adminB cannot list Tenant A workflows (GET /api/workflows)", async () => {
    const res = await asAdminBTargetingTenantA(
      request(app).get("/api/workflows"),
    );

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("adminB cannot create items in Tenant A (POST /api/items)", async () => {
    const res = await asAdminBTargetingTenantA(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId: workflowAId, title: "Sneaky Item" });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("adminB cannot view Tenant A audit logs (GET /api/audit-logs)", async () => {
    const res = await asAdminBTargetingTenantA(
      request(app).get("/api/audit-logs"),
    );

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("adminB cannot list Tenant A approval requests on an item", async () => {
    const res = await asAdminBTargetingTenantA(
      request(app).get(`/api/items/${itemAId}/approval-requests`),
    );

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});

describe("RBAC enforcement", () => {
  it("memberA cannot create SLA rules (requires ADMIN)", async () => {
    const res = await asMemberA(request(app).post("/api/sla-rules"))
      .set("Idempotency-Key", randomUUID())
      .send({
        workflowId: workflowAId,
        stateName: "Review",
        maxDurationMinutes: 60,
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("memberA cannot view audit logs (requires ADMIN)", async () => {
    const res = await asMemberA(request(app).get("/api/audit-logs"));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("memberA cannot create workflows (requires ADMIN)", async () => {
    const res = await asMemberA(request(app).post("/api/workflows"))
      .set("Idempotency-Key", randomUUID())
      .send({
        name: `Rogue Flow ${ts}`,
        states: [
          { name: "Open", stateType: "INITIAL", position: 0 },
          { name: "Closed", stateType: "TERMINAL", position: 1 },
        ],
        transitions: [
          {
            name: "Close",
            fromStateName: "Open",
            toStateName: "Closed",
            requiresApproval: false,
            allowedRoles: ["ADMIN"],
          },
        ],
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});

describe("own-tenant access works correctly", () => {
  it("adminA can access their own tenant items (GET /api/items/:id)", async () => {
    const res = await asAdminA(request(app).get(`/api/items/${itemAId}`));

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(itemAId);
    expect(res.body.data.title).toBe("Tenant A Item");
  });

  it("adminA can list their own tenant workflows", async () => {
    const res = await asAdminA(request(app).get("/api/workflows"));

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it("memberA can list items in their own tenant", async () => {
    const res = await asMemberA(request(app).get("/api/items"));

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it("memberA can create items in their own tenant", async () => {
    const res = await asMemberA(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId: workflowAId, title: "Member A Item" });

    expect(res.status).toBe(201);
    expect(res.body.data.title).toBe("Member A Item");
  });

  it("adminB can access their own tenant resources", async () => {
    const wfRes = await asAdminB(request(app).post("/api/workflows"))
      .set("Idempotency-Key", randomUUID())
      .send({
        name: `Tenant B Flow ${ts}`,
        states: [
          { name: "New", stateType: "INITIAL", position: 0 },
          { name: "Complete", stateType: "TERMINAL", position: 1 },
        ],
        transitions: [
          {
            name: "Finish",
            fromStateName: "New",
            toStateName: "Complete",
            requiresApproval: false,
            allowedRoles: ["ADMIN"],
          },
        ],
      });

    expect(wfRes.status).toBe(201);

    const listRes = await asAdminB(request(app).get("/api/workflows"));
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBeGreaterThanOrEqual(1);
  });
});
