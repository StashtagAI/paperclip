// HAN-17: names the model reorders or tidies still ground (cases from production drops); scattered or absent words don't.
import assert from "node:assert/strict";
import { ground } from "./extract.ts";

const IG = "https://www.instagram.com/reel/abc/";
const c = {
  platform: "instagram",
  url: IG,
  caption: "Easy Beef Birria / Quesabirria Taco Recipe",
  transcript: "Next up, Bijou Zaffron from Ormonde Jayne. Number three, Ambre Sultan, Serge Lutens. I love Byredo candles. Later we went to Africa.",
} as never;
const mk = (names: string[]) => ({ kind: "shop" as const, category: "Beauty", list_scope: null, tags: [], items: names.map((name) => ({ name, description: "" })) });

const dropped: string[] = [];
const kept = ground(mk(["Easy Beef Birria / Quesabirria Tacos", "Ormonde Jayne Bijou Zaffron", "Ambre Sultan by Serge Lutens", "Byredo Bal d'Afrique", "Byredo Africa", "Tacos"]), c, [], dropped);
assert.deepEqual(kept.items.map((i) => i.name), ["Easy Beef Birria / Quesabirria Tacos", "Ormonde Jayne Bijou Zaffron", "Ambre Sultan by Serge Lutens"]);
assert.deepEqual(dropped, ["Byredo Bal d'Afrique", "Byredo Africa", "Tacos"]);
assert.equal(kept.items[1].sources?.name, "capture");
console.log("ok grounding");
