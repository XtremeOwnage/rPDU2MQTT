---
title: Plan Storage
---

# Plan Storage

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Where floor plan images are saved: a folder or an S3-compatible bucket.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `PlanStorage` | object |  | Where floor plan images are saved: a folder or an S3-compatible bucket. |
| `PlanStorage.Directory` | string |  | Folder images are saved in. Blank uses 'plans' beside the program. In a container this must be on a mounted volume, or images are lost when the container is replaced. Not used when a bucket is set. |
| `PlanStorage.MaxMegabytes` | int | `10` | Largest image you can upload, in MB. Photos are shrunk in the browser first. Range 1–100. |
| `PlanStorage.ObjectStore` | object |  | An S3-compatible object store (AWS S3, MinIO, Ceph, Garage, R2) to keep images in instead of a directory. |
| `PlanStorage.ObjectStore.Endpoint` | string |  | The store's endpoint, for example 'https://s3.us-east-1.amazonaws.com' or 'http://minio:9000'. |
| `PlanStorage.ObjectStore.Bucket` | string |  | The bucket images are kept in. Setting it switches plan storage from the directory to this store. |
| `PlanStorage.ObjectStore.Region` | string | `us-east-1` | The region requests are signed for. Most self-hosted stores accept 'us-east-1'. |
| `PlanStorage.ObjectStore.AccessKeyId` | string |  | Access key id. |
| `PlanStorage.ObjectStore.SecretAccessKey` | string (secret) |  | Secret access key. |
| `PlanStorage.ObjectStore.Prefix` | string | `floorplans/` | Put before every file name, so the bucket can be shared with other apps. |
| `PlanStorage.ObjectStore.PathStyle` | bool | `true` | Use 'endpoint/bucket' addresses instead of 'bucket.endpoint'. Most self-hosted stores need this on. |
