// In-memory stand-in for the service-role Supabase client, for the process-link handler tests (security, retry).
export type Row = Record<string, unknown>;
type Filter = [op: "eq" | "neq" | "notin" | "gt" | "is", col: string, val: unknown];

/** Just enough of supabase-js's query builder for handler.ts, with the service role's view (no RLS). */
export class FakeDb {
  writes: { table: string; op: string; rows: Row[] }[] = [];
  tables: Record<string, Row[]>;
  private tokens: Record<string, string>;
  constructor(tables: Record<string, Row[]>, tokens: Record<string, string>) { this.tables = tables; this.tokens = tokens; }
  auth = { getUser: async (t: string) => ({ data: { user: this.tokens[t] ? { id: this.tokens[t] } : null } }) };
  from(table: string) { return new Query(this, table); }
  /** claim_stash_allowance's answer (HAN-132); tests set it to refuse. */
  allowance: Row = { allowed: true };
  /** claim_process_quota (HAN-37) and claim_stash_allowance: allow, and record the call like a write. */
  rpc(fn: string, args: Row) {
    this.writes.push({ table: `rpc:${fn}`, op: "rpc", rows: [args] });
    return Promise.resolve({ data: fn === "claim_stash_allowance" ? this.allowance : { allowed: true, alert: null }, error: null });
  }
}

class Query {
  private op = "select";
  private payload: Row[] = [];
  private filters: Filter[] = [];
  private mode: "many" | "single" | "maybe" = "many";
  private conflict: string[] = [];
  private ignoreDuplicates = false;
  private db: FakeDb;
  private table: string;
  private columns: string[] | null = null;
  constructor(db: FakeDb, table: string) { this.db = db; this.table = table; }
  /** Reads return only the listed columns (unset ones as null), as Postgres would, so a missing column shows up in tests. */
  select(cols?: string) { if (this.op === "select" && cols && cols !== "*") this.columns = cols.split(","); return this; }
  insert(p: Row | Row[]) { this.op = "insert"; this.payload = [p].flat(); return this; }
  update(p: Row) { this.op = "update"; this.payload = [p]; return this; }
  upsert(p: Row | Row[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = "upsert"; this.payload = [p].flat();
    this.conflict = o.onConflict?.split(",") ?? [this.table.endsWith("_lookups") ? "query_key" : "id"];
    this.ignoreDuplicates = !!o.ignoreDuplicates;
    return this;
  }
  eq(c: string, v: unknown) { this.filters.push(["eq", c, v]); return this; }
  neq(c: string, v: unknown) { this.filters.push(["neq", c, v]); return this; }
  /** `is(col, null)`: a column the fake never set counts as null */
  is(c: string, v: unknown) { this.filters.push(["is", c, v]); return this; }
  /** only the `not(col, "in", "(a,b)")` form handler.ts uses */
  not(c: string, _op: string, v: string) { this.filters.push(["notin", c, v.slice(1, -1).split(",")]); return this; }
  /** cache expiry: rows the fake never stamped count as fresh */
  gt(c: string, v: unknown) { this.filters.push(["gt", c, v]); return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }
  then<T>(ok: (r: { data: any; error: any }) => T, bad?: (e: unknown) => T) { return Promise.resolve(this.run()).then(ok, bad); }

  private run() {
    const rows = (this.db.tables[this.table] ??= []);
    const match = (r: Row) => this.filters.every(([op, c, v]) =>
      op === "eq" ? r[c] === v : op === "is" ? (r[c] ?? null) === v : op === "neq" ? r[c] !== v : op === "notin" ? !(v as string[]).includes(r[c] as string) : r[c] === undefined || (r[c] as string) > (v as string));
    let data: Row[];
    if (this.op === "select") data = rows.filter(match).map((r) => this.columns ? Object.fromEntries(this.columns.map((c) => [c, r[c] ?? null])) : r);
    else if (this.op === "update") data = rows.filter(match).map((r) => Object.assign(r, this.payload[0]));
    else {
      data = [];
      for (const p of this.payload) {
        const found = this.op === "upsert" ? rows.find((r) => this.conflict.every((c) => r[c] === p[c])) : undefined;
        if (found) { if (!this.ignoreDuplicates) data.push(Object.assign(found, p)); continue; }
        const r = { id: crypto.randomUUID(), ...p };
        rows.push(r);
        data.push(r);
      }
    }
    if (this.op !== "select") this.db.writes.push({ table: this.table, op: this.op, rows: structuredClone(data) });
    if (this.mode === "many") return { data, error: null };
    if (this.mode === "maybe") return { data: data[0] ?? null, error: null };
    return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: "not found" } };
  }
}
