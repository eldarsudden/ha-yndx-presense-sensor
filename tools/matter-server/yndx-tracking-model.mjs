import { realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const serverEntry = process.argv[1];
if (!serverEntry) throw new Error("The preload requires the Matter Server entry script.");

const serverUrl = pathToFileURL(realpathSync(serverEntry)).href;
const resolver = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@matter/model" && context.parentURL === import.meta.url) {
      return nextResolve(specifier, { ...context, parentURL: serverUrl });
    }
    return nextResolve(specifier, context);
  },
});

let model;
try {
  model = await import("@matter/model");
} finally {
  resolver.deregister();
}

const { AttributeModel, ClusterModel, Matter } = model;
const clusterId = 0x132ffc07;
const intervalId = 0x132f0001;

if (!Matter.clusters(clusterId)) {
  Matter.children.push(new ClusterModel({
    id: clusterId,
    name: "YandexRadarTracking",
    children: [
      new AttributeModel({
        id: intervalId,
        name: "TrackingInterval",
        type: "uint16",
        access: "RW VM",
        conformance: "O",
      }),
    ],
  }));
}

// Bindings verified on YNDX-00525 build 83. Loading this file sends no requests.
// Keep the original probe names for compatibility with installed preloads.
const { CommandModel, FieldModel } = model;
const zonesClusterId = 0x132ffc08;
const request = (id, name, response) => new CommandModel({
  id, name, direction: "request", access: "M", conformance: "O",
  ...(response ? { response } : {}),
  // Each supplied argument is one matter.js TlvStream.
  children: Array.from({ length: 5 }, (_, id) => new FieldModel({
    id, name: `Argument${id}`, type: "any", conformance: "O",
  })),
});

if (!Matter.clusters(zonesClusterId)) {
  const zones = new ClusterModel({
    id: zonesClusterId,
    name: "YandexRadarZoneCommandTest",
    children: [
      request(0x132f0002, "ProbeCreateZoneNested", "ProbeCreateZoneResponse"),
      new CommandModel({
        id: 0x132f0003, name: "ProbeCreateZoneResponse", direction: "response",
        conformance: "O",
        children: [new FieldModel({
          id: 0, name: "ZoneId", type: "uint16", conformance: "O",
        })],
      }),
      // Assume status-only replies until a specific response is confirmed.
      request(0x132f0004, "ProbeZoneCommand04"),
      request(0x132f0005, "ProbeZoneCommand05"),
      request(0x132f0006, "ProbeZoneCommand06"),
      request(0x132f0007, "ProbeZoneCommand07"),
    ],
  });
  Matter.children.push(zones);
  console.info("[YNDX] zone model loaded: 02,04,05,06,07");
} else {
  console.warn("[YNDX] zone model skipped: 0x132ffc08 already registered");
}
