jest.mock("../../src/generated/prisma/client", () => ({
  Prisma: { sql: jest.fn(), raw: jest.fn() },
}));

import {
  encodeCursor,
  decodeCursorPayload,
  paginate,
  parseCursor,
} from "../../src/shared/pagination";

const VALID_UUID = "7d8a1f6c-0b94-4e3f-a2c9-5b7d6e1a8c32";

describe("cursor encoding/decoding", () => {
  it("round-trips an object payload", () => {
    const payload = { id: VALID_UUID, createdAt: "2025-01-15T10:30:00.000Z" };
    const cursor = encodeCursor(payload);
    const decoded = decodeCursorPayload(cursor);
    expect(decoded.id).toBe(payload.id);
    expect(decoded.createdAt).toBe(payload.createdAt);
  });

  it("encodes Date createdAt as ISO string", () => {
    const date = new Date("2025-03-20T08:00:00.000Z");
    const cursor = encodeCursor({ id: VALID_UUID, createdAt: date });
    const decoded = decodeCursorPayload(cursor);
    expect(decoded.createdAt).toBe(date.toISOString());
  });

  it("throws on garbage base64", () => {
    expect(() => decodeCursorPayload("not-valid-base64!!!")).toThrow(
      "Invalid cursor",
    );
  });

  it("throws when decoded JSON has a non-UUID id", () => {
    const bad = Buffer.from(JSON.stringify({ id: "not-a-uuid" })).toString(
      "base64",
    );
    expect(() => decodeCursorPayload(bad)).toThrow("Invalid cursor");
  });
});

describe("parseCursor", () => {
  it("returns nulls when cursor is undefined", () => {
    const { cursorId, cursorDate } = parseCursor(undefined);
    expect(cursorId).toBeNull();
    expect(cursorDate).toBeNull();
  });

  it("parses a valid cursor with date", () => {
    const cursor = encodeCursor({
      id: VALID_UUID,
      createdAt: "2025-06-01T12:00:00.000Z",
    });
    const { cursorId, cursorDate } = parseCursor(cursor);
    expect(cursorId).toBe(VALID_UUID);
    expect(cursorDate).toEqual(new Date("2025-06-01T12:00:00.000Z"));
  });
});

describe("paginate", () => {
  function makeRecords(count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: `${VALID_UUID.slice(0, -1)}${i}`,
      createdAt: new Date(
        `2025-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`,
      ),
    }));
  }

  it("returns hasMore=true and trims when results exceed limit", () => {
    const records = makeRecords(6); // 6 records, limit=5 -> hasMore
    const { data, pagination } = paginate(records, 5);

    expect(data).toHaveLength(5);
    expect(pagination.hasMore).toBe(true);
    expect(pagination.cursor).toBeTruthy();
  });

  it("returns hasMore=false when results fit within limit", () => {
    const records = makeRecords(3);
    const { data, pagination } = paginate(records, 5);

    expect(data).toHaveLength(3);
    expect(pagination.hasMore).toBe(false);
  });

  it("returns null cursor for empty results", () => {
    const { data, pagination } = paginate([], 10);

    expect(data).toHaveLength(0);
    expect(pagination.cursor).toBeNull();
    expect(pagination.hasMore).toBe(false);
  });

  it("cursor points to the last item in the page", () => {
    const records = makeRecords(3);
    const { data, pagination } = paginate(records, 5);

    const decoded = decodeCursorPayload(pagination.cursor!);
    expect(decoded.id).toBe(data[data.length - 1].id);
  });
});
