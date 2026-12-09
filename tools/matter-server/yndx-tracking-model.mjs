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
