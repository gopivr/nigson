# Microfrontend hosting

Independent roots: `aws/services/frontend` (see [Deploy to AWS](../../../../docs/DEPLOYMENT.md)) and `ovh/frontend/{stage,prod}`. Copy the selected root's `.tfvars.example` and backend example, fill actual inputs, then run `terraform init -backend-config=backend.hcl` and review `terraform plan`. Frontend state keys are separate from backend state. No cloud apply has been run.

Build in the sibling microfrontend repository:

```bash
npm ci
npm run build:release -- --output /absolute/path/to/new-release
```

This builds the shell and all seven configured remotes with a same-origin federation manifest. Development proxy files are not deployment servers.

AWS: private versioned/encrypted S3 + signed CloudFront origin access, HTTPS and Route53 records. The **Frontend — Build and Deploy** workflow uploads the build to a new `releases/<commit>` prefix and then applies `aws/services/frontend` with that `release_id`; old prefixes remain for rollback.

OVH: use the backend stack's `frontend_network` output for existing private network/keypair inputs. Build and publish the container using the frontend repository's `deployment/Dockerfile`, with the artifact directory as Docker context; pin the resulting image digest and match the VM architecture. Private Ubuntu24.04 VMs sit behind a public TCP/443 load balancer. Set DNS to the frontend public IP. Through your VPN, authenticate Docker to the registry and install TLS certificate/key on each VM at `/etc/nigson/frontend/secrets/tls.crt` and `tls.key`, owner root/group101, directory0750/key0640. Start `sudo systemctl start nigson-frontend` after installing certificates; renew them and reload Nginx as part of operations. TLS/private registry credentials are never Terraform inputs.

Both providers serve SPA deep links while missing JS/remote entries remain errors. API/BFF calls preserve cookies, CSRF, queries and backend errors, with caching disabled. `backend_origin_hostname` must be a distinct, valid HTTPS backend origin that already routes public Commerce/Experience APIs and BFF paths. Configure backend BFF public origin, cookie/CSRF/CORS policy and Keycloak redirects for the frontend HTTPS hostname before login qualification. Integration stays private. Live DNS/TLS/login, WAF/monitoring, credentials and regional quotas remain deployment gates; frontend hosting does not remove existing backend cloud dependencies or qualify existing LocalStack-only product-media uploads.

Offline checks: `make infra-check` (includes `aws/services/frontend/tests/routes.test.cjs`).
