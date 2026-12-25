import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../custom_components/yndx_presence/www/yndx-presence-card.js", import.meta.url), "utf8");
const ctx = vm.createContext({ HTMLElement: class {}, customElements: { get: () => true }, window: {} });
vm.runInContext(source, ctx);
const run = (expression) => JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, ctx));

test("default palette stays unchanged and colors are normalized per zone", () => {
  assert.equal(run("zoneColor(zoneLayout({}, 2), 2)"), "#f0ac39");
  const layout = run('zoneLayout({name:"Kitchen",color:"#12ABCD",cells:[21,22]}, 2)');
  assert.equal(layout.color, "#12abcd");
  assert.deepEqual(layout.cells, [21,22]);
  assert.equal(layout.name, "Kitchen");
  assert.equal(run('zoneColor(zoneLayout({color:"#12ABCD"},2),2)'), "#12abcd");
});

test("entity-based rectangle config supports an optional color", () => {
  const zone = run('normalizeZone({entity:"binary_sensor.zone",color:"#FAB123",rect:{x:10,y:15,width:20,height:30}},0)');
  assert.equal(zone.color, "#fab123");
  assert.deepEqual(zone.rect, {x:10,y:15,width:20,height:30});
});

test("invalid colors are rejected instead of becoming raw CSS", () => {
  for (const value of ["red", "#123", "url(https://example.com/)", 7, null]) {
    assert.throws(() => run(`zoneLayout({color:${JSON.stringify(value)}},0)`), /hex color/);
  }
});
