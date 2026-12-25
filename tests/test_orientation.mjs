import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../custom_components/yndx_presence/www/yndx-presence-card.js", import.meta.url), "utf8");
const ctx = vm.createContext({ HTMLElement: class {}, customElements: { get: () => true }, window: {} });
vm.runInContext(source, ctx);
const run = expression => JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, ctx));
const walls = ["top", "right", "bottom", "left"];

test("four walls rotate marker, targets and rectangles in the same frame", () => {
  assert.deepEqual(run('SENSOR_WALLS.map(wall => orientPoint([50,0], wall))'), [[50,0],[100,50],[50,100],[0,50]]);
  assert.deepEqual(run('SENSOR_WALLS.map(wall => orientPoint([60,25], wall))'), [[60,25],[75,60],[40,75],[25,40]]);
  assert.deepEqual(run('SENSOR_WALLS.map(wall => orientRect([10,20,30,50], wall))'), [[10,20,30,50],[50,10,80,30],[70,50,90,80],[20,70,50,90]]);
  assert.equal(run('sensorWall()'), 'top');
  assert.throws(() => run('sensorWall("diagonal")'), /sensor_wall/);
});

test("every native cell round trips for both drawing grids", () => {
  for (const size of [16,20]) for (const wall of walls) {
    assert.equal(run(`Array.from({length:${size*size}},(_,c)=>orientCell(orientCell(c,${JSON.stringify(wall)},${size}),inverseWall(${JSON.stringify(wall)}),${size})).every((c,i)=>c===i)`), true);
  }
  assert.deepEqual(run('SENSOR_WALLS.map(wall => orientCell(21,wall,20))'), [21,38,378,361]);
});

test("imported geometry remains unmodified and anisotropic grid axes swap", () => {
  const result = run(`(()=>{const g={scale:{radar:[50,0],cell_x:5,cell_y:6.25,depth_m:8},boundary:[[50,0],[10,25],[90,25]],zones:[{endpoint:2,rects:[[10,20,30,50]]},{endpoint:3,points:[[15,20],[25,30],[40,20]]}]};const before=JSON.stringify(g);return {oriented:orientGeometry(g,"right"),unchanged:JSON.stringify(g)===before}})()`);
  assert.equal(result.unchanged,true);
  assert.deepEqual(result.oriented.scale,{radar:[100,50],cell_x:6.25,cell_y:5,depth_m:8});
  assert.deepEqual(result.oriented.boundary,[[100,50],[75,10],[75,90]]);
  assert.deepEqual(result.oriented.zones[0].rects,[[50,10,80,30]]);
  assert.deepEqual(result.oriented.zones[1].points,[[80,15],[70,25],[80,40]]);
});

test("local zone layout and labels follow the same visual rotation", () => {
  const z = run('orientZone({cells:[21,22],name:"Cooking",color:"#112233",rect:{x:10,y:20,width:20,height:30}},"right")');
  assert.deepEqual(z.cells,[38,58]);
  assert.deepEqual(z.rect,{x:50,y:10,width:30,height:20});
  assert.deepEqual(run('cellLabelPosition(orientZone({cells:[21,22]},"right").cells)'), [92.5,10]);
  assert.equal(z.color,"#112233");
});
