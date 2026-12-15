# Yandex tracking and zone model for Matter Server

Matter Server 1.6.1 can decode the YNDX-00525 position reports, but it needs a model for the vendor-specific interval attribute before it can change that attribute. This preload was tested with the Matter.js Server Docker image on Node.js 24.

The same model registers the vendor commands for creating, updating, enabling, disabling and deleting detection zones. If you already have the five-command model with `probeCreateZoneNested` and `probeZoneCommand04` through `07`, it is compatible. If you have the tracking-only model, replace that file and recreate the container using your existing Compose settings. The startup log should contain `[YNDX] zone model loaded: 02,04,05,06,07`. Loading the file sends no commands.

Keep all existing environment variables and volumes. Place `yndx-tracking-model.mjs` next to your Compose file and add these entries to the existing Matter Server service:

```yaml
volumes:
  - ./yndx-tracking-model.mjs:/app/yndx-tracking-model.mjs:ro
environment:
  NODE_OPTIONS: "--import=/app/yndx-tracking-model.mjs"
```

If you already set `NODE_OPTIONS`, append the `--import` option to its value. Recreate only the Matter Server container. Keep its existing data volume and network settings. To remove the preload, remove the mount and the `--import` option, then recreate the container again.
