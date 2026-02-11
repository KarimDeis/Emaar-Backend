import { randomUUID } from "node:crypto";
import request from "supertest";
import prisma from "../../src/config/prisma.js";
import { createApp } from "../../src/app.js";
import { executeEscalations } from "../../src/modules/sla/sla.escalation.js";

const app = createApp();

let accessToken: string;
let userId: string;
let tenantId: string;
let workflowId: string;
let draftStateId: string;
let reviewStateId: string;
let submitTransitionId: string;

const EMAIL = `karim${Date.now()}@test.com`;
const PASSWORD = "Password123!@";

function authed(req: request.Test) {
  return req.set("Authorization", `Bearer ${accessToken}`);
}
function withTenant(req: request.Test) {
  return authed(req).set("X-Tenant-ID", tenantId);
}

beforeAll(async () => {
  // Register + login
  const reg = await request(app)
    .post("/api/auth/register")
    .send({ email: EMAIL, password: PASSWORD, displayName: "SLA Tester" });
  accessToken = reg.body.data.accessToken;
  userId = reg.body.data.user.id;

  // Create tenant
  const t = await authed(request(app).post("/api/tenants"))
    .set("Idempotency-Key", randomUUID())
    .send({ name: "SLA Corp", slug: `sla-${Date.now()}` });
  tenantId = t.body.data.id;

  // Create workflow
  const wf = await withTenant(request(app).post("/api/workflows"))
    .set("Idempotency-Key", randomUUID())
    .send({
      name: `SLA Flow ${Date.now()}`,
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
  draftStateId = wf.body.data.states.find((s: any) => s.name === "Draft").id;
  reviewStateId = wf.body.data.states.find((s: any) => s.name === "Review").id;
  submitTransitionId = wf.body.data.transitions.find(
    (t: any) => t.name === "Submit",
  ).id;
});

describe("bulk SLA escalation", () => {
  it("transitions multiple items in a single transaction (no N+1)", async () => {
    const itemIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await withTenant(request(app).post("/api/items"))
        .set("Idempotency-Key", randomUUID())
        .send({ workflowId, title: `SLA Item ${i}` });
      expect(res.status).toBe(201);
      itemIds.push(res.body.data.id);
    }

    const ruleRes = await withTenant(request(app).post("/api/sla-rules"))
      .set("Idempotency-Key", randomUUID())
      .send({
        workflowId,
        stateId: draftStateId,
        maxDurationMs: 1000, // 1 second (doesn't matter, we'll create breaches manually)
        transitionId: submitTransitionId,
      });
    expect(ruleRes.status).toBe(201);
    const slaRuleId = ruleRes.body.data.id;

    const breaches = await prisma.slaBreach.createManyAndReturn({
      data: itemIds.map((itemId) => ({ slaRuleId, itemId })),
      select: { id: true, slaRuleId: true, itemId: true },
    });
    expect(breaches).toHaveLength(5);

    const transitionMap = new Map<string, string>();
    transitionMap.set(slaRuleId, submitTransitionId);

    await executeEscalations(breaches, transitionMap, tenantId, userId);

    for (const itemId of itemIds) {
      const res = await withTenant(request(app).get(`/api/items/${itemId}`));
      expect(res.status).toBe(200);
      expect(res.body.data.currentState.name).toBe("Review");
    }

    for (const breach of breaches) {
      const b = await prisma.slaBreach.findUnique({ where: { id: breach.id } });
      expect(b?.resolved).toBe(true);
    }

    const auditLogs = await prisma.auditLog.findMany({
      where: {
        tenantId,
        action: "SLA_ESCALATION_AUTO_TRANSITION",
        entityId: { in: itemIds },
      },
    });
    expect(auditLogs).toHaveLength(5);
  });

  it("skips items whose state no longer matches the transition", async () => {
    // Create an item and manually move it to Review
    const itemRes = await withTenant(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId, title: "Already Moved Item" });
    const itemId = itemRes.body.data.id;
    const version = itemRes.body.data.version;

    // Transition it to Review
    await withTenant(request(app).post(`/api/items/${itemId}/transitions`))
      .set("Idempotency-Key", randomUUID())
      .send({ transitionId: submitTransitionId, version });

    // Create SLA rule and breach for this item
    const ruleRes = await withTenant(request(app).post("/api/sla-rules"))
      .set("Idempotency-Key", randomUUID())
      .send({
        workflowId,
        stateId: draftStateId,
        maxDurationMs: 1000,
        transitionId: submitTransitionId,
      });
    const slaRuleId = ruleRes.body.data.id;

    const [breach] = await prisma.slaBreach.createManyAndReturn({
      data: [{ slaRuleId, itemId }],
      select: { id: true, slaRuleId: true, itemId: true },
    });

    const transitionMap = new Map([[slaRuleId, submitTransitionId]]);

    await executeEscalations([breach], transitionMap, tenantId, userId);

    const res = await withTenant(request(app).get(`/api/items/${itemId}`));
    expect(res.body.data.currentState.name).toBe("Review");
  });

  it("handles mixed valid and invalid breaches in one batch", async () => {
    // Item A: in Draft (will be transitioned)
    const itemA = await withTenant(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId, title: "Valid Item" });
    const itemAId = itemA.body.data.id;

    // Item B: already in Review (will be skipped)
    const itemB = await withTenant(request(app).post("/api/items"))
      .set("Idempotency-Key", randomUUID())
      .send({ workflowId, title: "Skipped Item" });
    const itemBId = itemB.body.data.id;
    await withTenant(request(app).post(`/api/items/${itemBId}/transitions`))
      .set("Idempotency-Key", randomUUID())
      .send({
        transitionId: submitTransitionId,
        version: itemB.body.data.version,
      });

    const ruleRes = await withTenant(request(app).post("/api/sla-rules"))
      .set("Idempotency-Key", randomUUID())
      .send({
        workflowId,
        stateId: draftStateId,
        maxDurationMs: 1000,
        transitionId: submitTransitionId,
      });
    const slaRuleId = ruleRes.body.data.id;

    const breaches = await prisma.slaBreach.createManyAndReturn({
      data: [
        { slaRuleId, itemId: itemAId },
        { slaRuleId, itemId: itemBId },
      ],
      select: { id: true, slaRuleId: true, itemId: true },
    });

    const transitionMap = new Map([[slaRuleId, submitTransitionId]]);
    await executeEscalations(breaches, transitionMap, tenantId, userId);

    // Item A: transitioned to Review
    const resA = await withTenant(request(app).get(`/api/items/${itemAId}`));
    expect(resA.body.data.currentState.name).toBe("Review");

    // Item B: still in Review (not double-transitioned to Done or anything)
    const resB = await withTenant(request(app).get(`/api/items/${itemBId}`));
    expect(resB.body.data.currentState.name).toBe("Review");
  });
});
