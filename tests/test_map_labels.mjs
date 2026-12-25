import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../custom_components/yndx_presence/www/yndx-presence-card.js", import.meta.url), "utf8");
const ctx = vm.createContext({ HTMLElement: class {}, customElements: { get: () => true }, window: {} });
vm.runInContext(source, ctx);
const position = (functionName, data) => JSON.parse(vm.runInContext(
  `JSON.stringify(${functionName}(${JSON.stringify(data)}))`, ctx));

test("painted Matter zones use the full central span, not a single column", () => {
  const left = [[25,31.25,31.25,75],[31.25,25,37.5,81.25],[37.5,25,43.75,81.25],[43.75,25,50,81.25]];
  const right = [[50,18.75,56.25,75],[56.25,18.75,62.5,75],[62.5,18.75,68.75,75],[68.75,31.25,75,68.75]];
  assert.deepEqual(position("rectsLabelPosition", left), [37.5,53.125]);
  assert.deepEqual(position("rectsLabelPosition", right), [62.5,46.875]);
  assert.deepEqual(position("rectsLabelPosition", [...left].reverse()), [37.5,53.125]);
});

test("disjoint and concave zones anchor inside an occupied span", () => {
  assert.deepEqual(position("rectsLabelPosition", [[0,0,20,20],[60,0,100,20]]), [80,10]);
  assert.deepEqual(position("rectsLabelPosition", [[10,0,30,20],[10,80,40,100]]), [20,10]);
});

test("a painted local grid uses the combined centre", () => {
  assert.deepEqual(position("cellLabelPosition", [21,22,41,42]), [10,10]);
});

test("labels centre their own widths at the zone anchor", () => {
  const label = { style: {} };
  ctx.label = label;
  ctx.map = { append(value) { assert.equal(value, label); } };
  vm.runInContext("placeMapLabel(map, label, [30, 70])", ctx);
  assert.equal(label.style.left, "30%");
  assert.equal(label.style.top, "70%");
  assert.equal(label.style.transform, "translate(-50%, -50%)");
  assert.equal(label.style.maxWidth, "60%");
});
