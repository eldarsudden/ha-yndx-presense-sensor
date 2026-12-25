import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../custom_components/yndx_presence/www/yndx-presence-card.js", import.meta.url), "utf8");
const ctx = vm.createContext({ HTMLElement: class {}, customElements: { get: () => true }, window: {} });
vm.runInContext(source, ctx);
const radar = (id, area_id, extra = {}) => ({id, area_id, model:"YNDX-00525", name:id, identifiers:[["matter", id]], ...extra});
const run = (hass) => JSON.parse(vm.runInContext(`JSON.stringify(panelRadars(${JSON.stringify(hass)}))`, ctx));

test("discovers Matter radars only and chooses the device's Area", () => {
  const radars = run({areas:{k:{name:"Kitchen"},l:{name:"Living room"}},devices:{
    a:radar("a","k"), b:radar("b","l"), c:radar("c",null,{name_by_user:"Hallway radar"}),
    disabled:radar("disabled","l",{disabled_by:"user"}),
    other:radar("other","k",{model:"Other"}), cloud:radar("cloud","k",{identifiers:[["yandex_station","s"]]}),
  }});
  assert.deepEqual(radars.map(r=>[r.id,r.title]), [["c","Hallway radar"],["a","Kitchen"],["b","Living room"]]);
});

test("multiple radars in one Area remain separate", () => {
  const radars=run({areas:{k:{name:"Kitchen"}},devices:{a:radar("a","k"),b:radar("b","k",{name:"Dining"})}});
  assert.deepEqual(radars.map(r=>r.title),["Kitchen · a","Kitchen · Dining"]);
});

test("missing and renamed Areas do not require manual configuration", () => {
  const devices={a:radar("a","k",{name:"Radar"})};
  assert.equal(run({devices,areas:{}})[0].title,"Radar");
  assert.equal(run({devices,areas:{k:{name:"Kitchen"}}})[0].title,"Kitchen");
  assert.equal(run({devices,areas:{k:{name:"Dining"}}})[0].title,"Dining");
  assert.deepEqual(run({}),[]);
});


test("available height accounts for panel position and ignores scrolling", () => {
  const usable = (height, host, grid) => vm.runInContext(`panelUsableHeight(${height},${host},${grid})`, ctx);
  assert.equal(usable(690, 0, 185), 505);
  assert.equal(usable(690, -300, -115), 505);
  assert.equal(usable(690, 60, 245), 445);
  assert.equal(usable(200, 0, 300), 0);
});
