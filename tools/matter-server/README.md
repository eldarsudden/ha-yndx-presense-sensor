# Yandex tracking model for Matter Server

Matter Server 1.6.1 can decode the YNDX-00525 position reports, but it needs a model for the vendor-specific interval attribute before it can change that attribute. This preload was tested with the Matter.js Server Docker image on Node.js 24.

Keep all existing environment variables and volumes. Place `yndx-tracking-model.mjs` next to your Compose file and add these entries to the existing Matter Server service:

```yaml
volumes:
  - ./yndx-tracking-model.mjs:/app/yndx-tracking-model.mjs:ro
environment:
  NODE_OPTIONS: "--import=/app/yndx-tracking-model.mjs"
```

If you already set `NODE_OPTIONS`, append the `--import` option to its value. Recreate only the Matter Server container. Keep its existing data volume and network settings. To remove the preload, remove the mount and the `--import` option, then recreate the container again.
